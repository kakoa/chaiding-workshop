/* 拆钉工坊 · 编辑器主程序 */
(function () {
  const NF = window.NF;
  const R = NF.Render;
  const $ = function (id) { return document.getElementById(id); };

  const App = {
    project: null,
    levelIndex: 0,
    activeLayer: 0,
    selection: new Set(),
    tool: 'select',
    view: { panX: 0, panY: 0, scale: 1 },
    viewport: { w: 1, h: 1, dpr: 1 },
    viewManual: false,
    hover: null,
    drag: null,
    pan: null,
    spaceDown: false,
    mouse: { sx: 0, sy: 0, wx: 0, wy: 0, inside: false },
    history: { stack: [], index: -1 },
    playing: false,
    saveTimer: null,
    lastPlankColor: NF.PLANK_COLORS[0],
    lastAnchorColor: NF.ANCHOR_COLORS[0],
    /* 「木板」工具下次绘制使用的形状：{ kind: 内置形状 key（见 NF.BUILTIN_SHAPES）|'poly', id: 自定义形状 id } */
    plankShape: { kind: 'rect', id: null },
    ui: NF.loadUI(),
    confirmResolver: null,
    pointerId: null,
    initialized: false
  };
  window.__NF_APP = App;

  const els = {};
  const refIds = [
    'app', 'canvas', 'stage', 'emptyHint', 'playHud', 'hudNails', 'hudTime',
    'winCard', 'winTime', 'winNails', 'winNote', 'winTitle', 'winSub', 'winBadgeUse', 'levelSelect', 'btnNewLevel', 'btnDupLevel',
    'btnDelLevel', 'btnUndo', 'btnRedo', 'saveChip', 'saveChipText', 'btnImport',
    'btnExport', 'exportMenu', 'fileInput', 'btnPlay', 'btnHelp', 'selectionSection',
    'selTypeBadge', 'propFields', 'inpName', 'inpWinMode', 'inpGravity', 'gravVal',
    'inpClearY', 'inpGrid', 'inpWidth', 'inpHeight', 'inpSnap', 'btnFitView',
    'btnFitTool', 'toolHint', 'coordText', 'countText', 'playStateText', 'zoomText',
    'btnZoomIn', 'btnZoomOut', 'btnZoomReset', 'helpModal', 'helpDontShow',
    'confirmModal', 'confirmTitle', 'confirmText', 'confirmOk', 'confirmCancel',
    'toastWrap', 'btnExitPlay', 'btnResetPlay', 'btnWinAgain', 'btnWinExit',
    'btnImport2', 'btnExport2', 'storageNote',
    'layerList', 'btnAddLayer', 'inpShowN', 'layerNote', 'showDirSeg', 'layerCountBadge',
    'collectorSection', 'ctlCountBadge', 'btnAddRule', 'ctlStages', 'ctlRules', 'ctlNote', 'ctlTriple',
    'btnAddLimit', 'ctlLimits', 'ctlLimitNote', 'ctlLimitBadge',
    'inpNailScale', 'nailScaleVal', 'inpPlankAlpha', 'plankAlphaVal',
    'inpPlankOutline', 'plankOutlineVal',
    'plankPaletteRow', 'plankPaletteVal', 'btnPlankPaletteReset',
    'colorPickerModal', 'cpTitle', 'cpSub', 'cpClose', 'cpSV', 'cpHue', 'cpOld', 'cpNew',
    'cpHex', 'cpR', 'cpG', 'cpB', 'cpHsv', 'cpPresets', 'cpDelete', 'cpCancel', 'cpOk', 'playTools', 'btnToolReroll', 'btnToolClear', 'btnToolShrink',
    'cntToolReroll', 'cntToolClear', 'cntToolShrink',
    'shapeSection', 'shapeGrid', 'shapeNote', 'btnOpenBoard', 'boardModal', 'boardCanvas',
    'boardName', 'btnBoardSave', 'btnBoardCancel', 'btnBoardClose', 'btnBoardUndo',
    'btnBoardClear', 'boardModeSeg', 'boardTip', 'boardMeta', 'boardSnap', 'boardStage'
  ];
  refIds.forEach(function (id) { els[id] = $(id); });
  App.els = els;
  App.ctx = els.canvas.getContext('2d');

  /* 木板不透明度：全局显示偏好（UI 偏好，不是关卡数据），编辑器与试玩共用 R.PLANK_ALPHA。
   * 存在 App.ui.plankAlpha；旧用户没有这一项时用默认值 0.72。 */
  R.setPlankAlpha(App.ui.plankAlpha === undefined ? R.PLANK_ALPHA_DEFAULT : App.ui.plankAlpha);

  /* 木板轮廓粗细（描边线宽，屏幕像素）—— 同样是全局显示偏好（不是关卡数据），
   * 存在 App.ui.plankOutline，编辑器与试玩共用 R.PLANK_OUTLINE；旧用户没有这一项时用默认值 1.3。 */
  R.setPlankOutline(App.ui.plankOutline === undefined ? R.PLANK_OUTLINE_DEFAULT : App.ui.plankOutline);

  /* ---------------- 基础 ---------------- */

  function level() {
    return App.project && App.project.levels[App.levelIndex];
  }

  function allObjects() {
    const lv = level();
    return lv ? lv.objects : [];
  }

  function byId(id) {
    const list = allObjects();
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function selected() {
    const out = [];
    App.selection.forEach(function (id) {
      const o = byId(id);
      if (o) out.push(o);
    });
    return out;
  }

  /* ---------------- 图层 ---------------- */

  function layerCount() {
    const lv = level();
    return Math.max(1, (lv && lv.layers) || 1);
  }

  function curLayer() {
    return NF.clamp(App.activeLayer | 0, 0, layerCount() - 1);
  }

  function layerObjects(i) {
    const lv = level();
    if (!lv) return [];
    return lv.objects.filter(function (o) { return (o.layer || 0) === i; });
  }

  function showDir() {
    return App.ui.showDir === 'above' ? 'above' : 'below';
  }

  function showN() {
    if (App.ui.showN === undefined || App.ui.showN === null || App.ui.showN === '') return 1;
    const v = parseInt(App.ui.showN, 10);
    if (!isFinite(v)) return 1;
    return NF.clamp(v, 0, 8);
  }

  /* 某层当前是否显示（当前层 + 上方/下方 N 层透视参照） */
  function isLayerShown(i) {
    const cur = curLayer();
    if (i === cur) return true;
    const n = showN();
    if (n <= 0) return false;
    return showDir() === 'below'
      ? (i < cur && i >= cur - n)
      : (i > cur && i <= cur + n);
  }

  /* 从 App.ui 恢复当前关卡正在编辑的层 */
  function syncActiveLayer() {
    const lv = level();
    if (!lv) { App.activeLayer = 0; return; }
    const map = App.ui.layerByLevel || {};
    let want = map[lv.id];
    if (want === undefined || want === null) want = layerCount() - 1;
    App.activeLayer = NF.clamp(want | 0, 0, layerCount() - 1);
  }

  function rememberActiveLayer() {
    const lv = level();
    if (!lv) return;
    App.ui.layerByLevel = App.ui.layerByLevel || {};
    App.ui.layerByLevel[lv.id] = curLayer();
    NF.saveUI(App.ui);
  }

  function setActiveLayer(i) {
    const c = NF.clamp(i, 0, layerCount() - 1);
    if (c === curLayer()) return;
    App.activeLayer = c;
    App.selection.clear();
    App.hover = null;
    App.drag = null;
    App.marquee = null;
    rememberActiveLayer();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    updateHover();
  }

  function addLayer() {
    const lv = level();
    if (!lv) return;
    const count = layerCount();
    if (count >= NF.MAX_LAYERS) {
      toast('最多支持 ' + NF.MAX_LAYERS + ' 层', 'warn');
      return;
    }
    lv.layers = count + 1;
    lv.objects.forEach(function (o) { o.layer = o.layer || 0; });
    App.activeLayer = count;
    App.selection.clear();
    App.hover = null;
    rememberActiveLayer();
    commitHistory();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    updateHover();
    toast('已新建「第 ' + (count + 1) + ' 层」');
  }

  async function deleteLayer(i) {
    const lv = level();
    if (!lv) return;
    if (layerCount() <= 1) {
      toast('至少保留一层', 'warn');
      return;
    }
    const objs = layerObjects(i);
    if (objs.length) {
      const ok = await askConfirm({
        title: '删除图层',
        text: '确定删除「第 ' + (i + 1) + ' 层」？其中的 ' + objs.length + ' 个对象会一并删除，可用 Ctrl+Z 撤销。',
        okText: '删除'
      });
      if (!ok) return;
    }
    const cur = level();
    if (!cur || i >= layerCount()) return;
    const oldCur = curLayer();
    cur.objects = cur.objects.filter(function (o) { return (o.layer || 0) !== i; });
    cur.objects.forEach(function (o) {
      const L = o.layer || 0;
      if (L > i) o.layer = L - 1;
    });
    cur.layers = layerCount() - 1;
    let newCur;
    if (i < oldCur) newCur = oldCur - 1;
    else if (i > oldCur) newCur = oldCur;
    else newCur = i;
    App.activeLayer = NF.clamp(newCur, 0, cur.layers - 1);
    App.selection.clear();
    App.hover = null;
    App.drag = null;
    rememberActiveLayer();
    commitHistory();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    updateHover();
    toast('已删除「第 ' + (i + 1) + ' 层」');
  }

  function moveSelectionToLayer(target) {
    const lv = level();
    if (!lv) return;
    const objs = selected();
    if (!objs.length) return;
    target = NF.clamp(target, 0, layerCount() - 1);
    const moving = objs.filter(function (o) { return (o.layer || 0) !== target; });
    if (!moving.length) return;
    /* 换层后不能和那一层已有的木板重叠 */
    const probes = moving.map(function (o) { return Object.assign({}, o, { layer: target }); });
    const hit = groupConflict(probes, objs.map(function (o) { return o.id; }), overlapBaseline(objs));
    if (hit) {
      toast('移到「第 ' + (target + 1) + ' 层」会和那一层的木板重叠，先挪开一点再试', 'warn');
      return;
    }
    moving.forEach(function (o) { o.layer = target; });
    App.selection.clear();
    App.hover = null;
    commitHistory();
    rebuildSelectionPanel();
    updateCounts();
    toast('已移到「第 ' + (target + 1) + ' 层」');
  }

  function rebuildLayerPanel(skipInput) {
    const lv = level();
    if (!lv || !els.layerList) return;
    const count = layerCount();
    const cur = curLayer();

    if (els.layerCountBadge) els.layerCountBadge.textContent = '共 ' + count + ' 层';
    if (els.btnAddLayer) {
      els.btnAddLayer.disabled = count >= NF.MAX_LAYERS;
      els.btnAddLayer.title = count >= NF.MAX_LAYERS ? ('最多 ' + NF.MAX_LAYERS + ' 层') : '在最上方新建一层';
    }

    els.layerList.innerHTML = '';
    for (let i = count - 1; i >= 0; i--) {
      const objs = layerObjects(i);
      let p = 0, a = 0, n = 0;
      objs.forEach(function (o) {
        if (o.type === 'plank') p++;
        else if (o.type === 'anchor') a++;
        else n++;
      });
      const shown = isLayerShown(i);
      const card = document.createElement('div');
      card.className = 'layer-card' + (i === cur ? ' active' : '') + (shown ? '' : ' off');
      card.dataset.layer = i;
      card.setAttribute('role', 'button');
      card.tabIndex = 0;

      const num = document.createElement('span');
      num.className = 'layer-num';
      num.textContent = i + 1;

      const main = document.createElement('div');
      main.className = 'layer-main';
      const nm = document.createElement('div');
      nm.className = 'layer-name';
      nm.textContent = '第 ' + (i + 1) + ' 层' +
        (count > 1 && i === count - 1 ? ' · 顶层' : '') +
        (count > 1 && i === 0 ? ' · 底层' : '');
      const meta = document.createElement('div');
      meta.className = 'layer-meta';
      meta.textContent = objs.length ? ('木板 ' + p + ' · 平台 ' + a + ' · 钉子 ' + n) : '空层';
      main.appendChild(nm);
      main.appendChild(meta);

      const state = document.createElement('span');
      state.className = 'layer-state';
      state.textContent = i === cur ? '编辑中' : (shown ? '参照' : '隐藏');

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'layer-del';
      del.title = '删除这一层';
      del.innerHTML = '<svg class="icon"><use href="#i-trash"></use></svg>';
      del.disabled = count <= 1;
      del.addEventListener('click', function (ev) { ev.stopPropagation(); deleteLayer(i); });

      card.appendChild(num);
      card.appendChild(main);
      card.appendChild(state);
      card.appendChild(del);
      card.addEventListener('click', function () { setActiveLayer(i); });
      card.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setActiveLayer(i); }
      });
      els.layerList.appendChild(card);
    }

    if (els.inpShowN && !skipInput) els.inpShowN.value = showN();
    if (els.showDirSeg) {
      els.showDirSeg.querySelectorAll('[data-dir]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-dir') === showDir());
      });
    }
    if (els.layerNote) {
      let note;
      if (count > 1) {
        const dir = showDir();
        const hasThis = dir === 'below' ? (cur > 0) : (cur < count - 1);
        const hasOther = dir === 'below' ? (cur < count - 1) : (cur > 0);
        note = '正在编辑第 ' + (cur + 1) + ' 层（共 ' + count + ' 层）。参照层只做透视显示，不可编辑；点击卡片切换编辑层。';
        if (showN() > 0 && !hasThis && hasOther) {
          note += '当前是' + (dir === 'below' ? '最底层，下方没有层' : '最顶层，上方没有层') +
            '，切到「' + (dir === 'below' ? '上方' : '下方') + '」可看' + (dir === 'below' ? '上层' : '下层') + '参照。';
        }
      } else {
        note = '点击「＋ 新建层」增加一层。多层时木板为半透明材质，可透过上层看到下层；上下参照层不可编辑。';
      }
      els.layerNote.textContent = note;
    }
  }

  function bindLayerEvents() {
    if (els.btnAddLayer) els.btnAddLayer.addEventListener('click', addLayer);
    if (els.showDirSeg) {
      els.showDirSeg.querySelectorAll('[data-dir]').forEach(function (b) {
        b.addEventListener('click', function () {
          const dir = b.getAttribute('data-dir') === 'above' ? 'above' : 'below';
          if (showDir() === dir) return;
          App.ui.showDir = dir;
          NF.saveUI(App.ui);
          rebuildLayerPanel();
        });
      });
    }
    if (els.inpShowN) {
      els.inpShowN.addEventListener('input', function () {
        const v = parseInt(els.inpShowN.value, 10);
        if (!isFinite(v)) return;
        App.ui.showN = NF.clamp(v, 0, 8);
        NF.saveUI(App.ui);
        rebuildLayerPanel(true);
      });
      els.inpShowN.addEventListener('change', function () {
        const v = NF.clamp(parseInt(els.inpShowN.value, 10) || 0, 0, 8);
        App.ui.showN = v;
        NF.saveUI(App.ui);
        rebuildLayerPanel();
      });
    }
  }

  /* ---------------- 采集器颜色控制器 ---------------- */

  function collectorCfg(lv) {
    if (!lv.collector || typeof lv.collector !== 'object') lv.collector = { rules: [], limits: [] };
    if (!Array.isArray(lv.collector.rules)) lv.collector.rules = [];
    if (!Array.isArray(lv.collector.limits)) lv.collector.limits = [];
    return lv.collector;
  }

  function ctlModeLabel(mode) {
    return mode === 'weight' ? '按数量加权' : '最多钉子';
  }

  function collectorRuleSummary(rule) {
    return '阶段 ' + rule.from + (rule.to > rule.from ? '～' + rule.to : '') + ' · ' + ctlModeLabel(rule.mode);
  }

  function collectorLimitSummary(limit) {
    return '前 ' + limit.upto + ' 个阶段最多 ' + limit.colors + ' 种颜色';
  }

  /* 添加规则：带 rule 参数时直接追加（预设按钮）；否则从第一个还没被覆盖的阶段开始，
   * 一直延伸到最后一个未覆盖的阶段。阶段 1 默认「最多钉子 · 100%」（最简单），后面阶段默认「按数量加权 · 60%」 */
  function addCollectorRule(rule) {
    const lv = level();
    if (!lv) return;
    const cfg = collectorCfg(lv);
    if (cfg.rules.length >= NF.COLLECTOR_MAX_RULES) {
      toast('最多 ' + NF.COLLECTOR_MAX_RULES + ' 条规则', 'warn');
      return;
    }
    if (rule) {
      cfg.rules.push({ from: rule.from, to: rule.to, mode: rule.mode === 'weight' ? 'weight' : 'max', prob: NF.clamp(Math.round(rule.prob), 0, 100) });
      commitHistory();
      renderCollectorPanel();
      toast('已添加规则：' + collectorRuleSummary(cfg.rules[cfg.rules.length - 1]));
      return;
    }
    const stages = NF.collectorStages(lv);
    const K = Math.max(1, stages.length);
    const covered = function (s) {
      return cfg.rules.some(function (r) { return s >= r.from && s <= r.to; });
    };
    let found = 0;
    for (let s = 1; s <= K; s++) { if (!covered(s)) { found = s; break; } }
    if (!found) {
      toast('所有阶段都已有规则，直接修改现有规则即可', 'warn');
      return;
    }
    let to = found;
    for (let s = found + 1; s <= K; s++) { if (covered(s)) break; to = s; }
    const r = { from: found, to: to, mode: found === 1 ? 'max' : 'weight', prob: found === 1 ? 100 : 60 };
    cfg.rules.push(r);
    commitHistory();
    renderCollectorPanel();
    toast('已添加规则：' + collectorRuleSummary(r));
  }

  function removeCollectorRule(idx) {
    const lv = level();
    if (!lv) return;
    const rules = collectorCfg(lv).rules;
    if (idx < 0 || idx >= rules.length) return;
    rules.splice(idx, 1);
    commitHistory();
    renderCollectorPanel();
    toast('已删除规则 ' + (idx + 1));
  }

  function updateCollectorRule(idx, patch, commit) {
    const lv = level();
    if (!lv) return;
    const r = collectorCfg(lv).rules[idx];
    if (!r) return;
    if (patch.from !== undefined || patch.to !== undefined) {
      let from = patch.from !== undefined ? NF.clamp(Math.round(patch.from) || 1, 1, NF.MAX_LAYERS) : r.from;
      let to = patch.to !== undefined ? NF.clamp(Math.round(patch.to) || 1, 1, NF.MAX_LAYERS) : r.to;
      if (to < from) {
        if (patch.from !== undefined && patch.to === undefined) to = from;
        else from = to;
      }
      r.from = from;
      r.to = to;
    }
    if (patch.mode !== undefined) r.mode = patch.mode === 'weight' ? 'weight' : 'max';
    if (patch.prob !== undefined) r.prob = NF.clamp(Math.round(patch.prob) || 0, 0, 100);
    if (commit) commitHistory();
    renderCollectorPanel();
  }

  /* ---- 每层出现颜色数（累计上限）：{ upto, colors } = 前 upto 个阶段一共最多出现 colors 种颜色 ---- */

  /* 添加限制：默认颜色数比现有最严的一条少 1；阶段数从当前阶段数往下找第一个还没被占用的 */
  function addCollectorLimit() {
    const lv = level();
    if (!lv) return;
    const cfg = collectorCfg(lv);
    const limits = cfg.limits;
    if (limits.length >= NF.COLLECTOR_MAX_LIMITS) {
      toast('最多 ' + NF.COLLECTOR_MAX_LIMITS + ' 条颜色限制', 'warn');
      return;
    }
    const stages = NF.collectorStages(lv);
    const K = Math.max(1, stages.length);
    const used = {};
    limits.forEach(function (l) { used[l.upto] = true; });
    let colors = NF.NAIL_COLORS.length;
    limits.forEach(function (l) { colors = Math.min(colors, l.colors); });
    colors = Math.max(1, colors - 1);
    let upto = 0;
    for (let n = K; n >= 1; n--) { if (!used[n]) { upto = n; break; } }
    if (!upto) {
      toast('前 ' + K + ' 个阶段都已有颜色限制，直接修改现有条目即可', 'warn');
      return;
    }
    const r = { upto: upto, colors: colors };
    limits.push(r);
    limits.sort(function (a, b) { return a.upto - b.upto; });
    commitHistory();
    renderCollectorPanel();
    toast('已添加颜色限制：' + collectorLimitSummary(r));
  }

  function removeCollectorLimit(idx) {
    const lv = level();
    if (!lv) return;
    const limits = collectorCfg(lv).limits;
    if (idx < 0 || idx >= limits.length) return;
    const gone = limits[idx];
    limits.splice(idx, 1);
    commitHistory();
    renderCollectorPanel();
    toast('已删除颜色限制：前 ' + gone.upto + ' 个阶段');
  }

  function updateCollectorLimit(idx, patch, commit) {
    const lv = level();
    if (!lv) return;
    const limits = collectorCfg(lv).limits;
    const it = limits[idx];
    if (!it) return;
    if (patch.colors !== undefined) {
      it.colors = NF.clamp(Math.round(patch.colors) || 1, 1, NF.NAIL_COLORS.length);
    }
    let merged = false;
    if (patch.upto !== undefined) {
      const next = NF.clamp(Math.round(patch.upto) || 1, 1, NF.MAX_LAYERS);
      if (next !== it.upto) {
        const conflict = limits.findIndex(function (l, i) { return i !== idx && l.upto === next; });
        if (conflict >= 0) {
          /* 改成已占用的阶段数：两条合并，取更严（颜色更少）的那条 */
          limits[conflict].colors = Math.min(limits[conflict].colors, it.colors);
          limits.splice(idx, 1);
          merged = true;
        } else {
          it.upto = next;
        }
        limits.sort(function (a, b) { return a.upto - b.upto; });
      }
    }
    if (commit) commitHistory();
    renderCollectorPanel();
    if (merged) toast('相同的阶段数已合并，保留更严的颜色数', 'warn');
  }

  /* 限制卡片的说明文字 */
  function collectorLimitPreview(lv, limit, stages) {
    const K = Math.max(1, stages.length);
    const c = limit.colors;
    const u = Math.min(limit.upto, K);
    if (c >= NF.NAIL_COLORS.length) {
      return { tone: '', text: '最多 7 种 = 不限制（7 种颜色全部可用），等同删掉这条。' };
    }
    if (!stages.length) {
      return { tone: '', text: '当前关卡还没有钉子；放好钉子后，前 ' + limit.upto + ' 个阶段最多出现 ' + c + ' 种颜色。' };
    }
    if (limit.upto > K) {
      return { tone: '', text: '前 ' + u + ' 个阶段（当前只有 ' + K + ' 个阶段）最多出现 ' + c + ' 种颜色；以后新增的阶段也在限制内。' };
    }
    if (u >= K) {
      return { tone: '', text: '阶段 1～' + u + ' 一共最多出现 ' + c + ' 种颜色：试玩时从 7 色里随机挑出 ' + c + ' 种，所有阶段只用它们。' };
    }
    return { tone: '', text: '阶段 1～' + u + ' 一共最多出现 ' + c + ' 种颜色；阶段 ' + (u + 1) + ' 起如果没被别的限制覆盖，恢复 7 种。' };
  }

  /* 限制卡片：前 [N 个阶段] 最多 [k 种颜色] */
  function buildLimitCard(lv, stages, limit, idx) {
    const K = Math.max(1, stages.length);
    const maxUpto = Math.max(K, limit.upto, 1);
    const card = document.createElement('div');
    card.className = 'ctl-rule ctl-limit';
    card.dataset.limit = String(idx);

    const head = document.createElement('div');
    head.className = 'ctl-rule-head';
    const title = document.createElement('span');
    title.className = 'ctl-rule-title';
    title.textContent = '限制 ' + (idx + 1);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'ctl-rule-del';
    del.title = '删除这条颜色限制';
    del.innerHTML = '<svg class="icon"><use href="#i-trash"></use></svg>';
    del.addEventListener('click', function () { removeCollectorLimit(idx); });
    head.appendChild(title);
    head.appendChild(del);
    card.appendChild(head);

    const row = document.createElement('div');
    row.className = 'ctl-rule-row';
    const lead = document.createElement('span');
    lead.className = 'ctl-rule-label';
    lead.textContent = '前';
    const uptoOpts = [];
    for (let n = 1; n <= maxUpto; n++) uptoOpts.push({ value: n, label: n + ' 个阶段' });
    const uptoWrap = ctlSelectEl(uptoOpts, limit.upto, '前几个阶段', function (v) {
      updateCollectorLimit(idx, { upto: parseInt(v, 10) }, true);
    });
    const mid = document.createElement('span');
    mid.className = 'ctl-rule-label';
    mid.textContent = '最多';
    const colorOpts = [];
    for (let k = 1; k <= NF.NAIL_COLORS.length; k++) {
      colorOpts.push({ value: k, label: k >= NF.NAIL_COLORS.length ? (k + ' 种（不限）') : (k + ' 种颜色') });
    }
    const colorWrap = ctlSelectEl(colorOpts, limit.colors, '最多出现几种颜色', function (v) {
      updateCollectorLimit(idx, { colors: parseInt(v, 10) }, true);
    });
    row.appendChild(lead);
    row.appendChild(uptoWrap);
    row.appendChild(mid);
    row.appendChild(colorWrap);
    card.appendChild(row);

    const preview = document.createElement('div');
    const p = collectorLimitPreview(lv, limit, stages);
    preview.className = 'ctl-preview' + (p.tone ? ' ' + p.tone : '');
    preview.textContent = p.text;
    card.appendChild(preview);
    return card;
  }

  /* 规则卡片里的说明文字（随阶段可点击钉子数、策略、概率实时变化） */
  function collectorRulePreview(lv, rule, stages) {
    const prob = NF.clamp(Math.round(rule.prob) || 0, 0, 100);
    const inRange = stages.filter(function (s) { return s.stage >= rule.from && s.stage <= rule.to; });
    const tail = prob >= 100 ? '' : (prob <= 0 ? ' 概率 0%：实际等同于纯随机。' : ' 每次生成有 ' + prob + '% 概率按此规则，其余 ' + (100 - prob) + '% 纯随机。');
    if (!inRange.length) {
      return { tone: 'warn', text: '所选阶段还没有钉子，试玩时不会触发这条规则。' };
    }
    const st = inRange[0];
    const n = st.nails.length;
    let text = '';
    let tone = '';
    if (rule.mode === 'weight') {
      text = '阶段 ' + st.stage + '（' + n + ' 枚钉子）：按各色剩余数量加权随机，越多越容易被选中；两只采集器保持不同色。';
    } else if (st.stage === 1) {
      /* 开局可点击：钉帽完全露出、不被更高层的木板 / 平台 / 钉子盖住（盖住一点就点不到） */
      const clickN = NF.stageClickableNails(lv, st.nails).length;
      const hidden = n - clickN;
      const hideTail = hidden > 0 ? ' 另有 ' + hidden + ' 枚被更高层的木板/平台/钉子盖住、开局点不到（也会分成主色，计入 3 枚一组）。' : '';
      const need = NF.COLLECTOR_CLEAR_TWO_MIN;
      if (clickN >= 9) {
        const k = NF.collectorStage1Split(clickN);
        tone = 'ok';
        text = '阶段 1 开局可点击 ' + clickN + ' 枚钉子：先分 ' + k + ' 枚主色（3 的倍数、>6 ✓，前 6 枚就能消掉两只采集器），两只采集器都用它——必定匹配最多的颜色。' + hideTail;
      } else if (clickN >= need) {
        const k = NF.collectorStage1Split(clickN);
        tone = 'ok';
        text = '阶段 1 开局可点击 ' + clickN + ' 枚钉子：先分 ' + k + ' 枚主色（3 的倍数，刚好能消掉两只采集器），两只采集器都用它；再加 ' + (9 - clickN) + ' 枚可满足「>6」保底。' + hideTail;
      } else if (clickN >= 1) {
        tone = 'warn';
        text = '阶段 1 开局可点击 ' + clickN + ' 枚钉子：消掉两只采集器至少需要 ' + need + ' 枚同色钉子，请再加 ' + (need - clickN) + ' 枚；现在这 ' + clickN + ' 枚全分成主色（两只采集器都用它），主色余数由后面阶段的钉子补成 3 的倍数。' + hideTail;
      } else {
        tone = 'warn';
        text = '阶段 1 没有开局可点击的钉子（都被更高层的木板/平台/钉子盖住了），无法保证开局主色：请减少遮挡，或再加 ' + need + ' 枚完全露出的钉子。';
      }
    } else {
      text = '阶段 ' + st.stage + '（' + n + ' 枚钉子）：取剩余钉子最多的颜色（有 >6 枚的颜色时优先），两只采集器可同色。';
    }
    if (inRange.length > 1) {
      const rest = inRange.slice(1).map(function (s) { return '阶段 ' + s.stage; }).join('、');
      if (rule.mode === 'max' && st.stage === 1) {
        text += ' 同一规则也覆盖' + rest + '（主色保底分色只对阶段 1 启用，后面阶段直接取当时最多的颜色）。';
      } else {
        text += ' 同一规则也覆盖' + rest + '，按各阶段当时各色钉子的数量分别计算。';
      }
    }
    return { tone: tone, text: text + tail };
  }

  /* 下拉框：options = [{value, label}] */
  function ctlSelectEl(options, value, ariaLabel, onChange) {
    const wrap = document.createElement('div');
    wrap.className = 'select-wrap ctl-select';
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', ariaLabel || '');
    options.forEach(function (op) {
      const o = document.createElement('option');
      o.value = String(op.value);
      o.textContent = op.label;
      sel.appendChild(o);
    });
    sel.value = String(value);
    if (sel.selectedIndex < 0 && options.length) sel.value = String(options[0].value);
    sel.addEventListener('change', function () { onChange(sel.value); });
    wrap.appendChild(sel);
    wrap.insertAdjacentHTML('beforeend', '<svg class="icon select-chevron"><use href="#i-chevron"></use></svg>');
    return wrap;
  }

  function ctlStageOptions(lv, stages, maxOpt) {
    const byStage = {};
    stages.forEach(function (s) { byStage[s.stage] = s; });
    const list = [];
    for (let s = 1; s <= maxOpt; s++) {
      const st = byStage[s];
      list.push({
        value: s,
        label: st
          ? ('阶段 ' + s + ' · ' + st.nails.length + ' 枚')
          : ('阶段 ' + s + '（无钉子）')
      });
    }
    return list;
  }

  function buildRuleCard(lv, stages, rule, idx) {
    const maxOpt = Math.max(stages.length, rule.from, rule.to, 1);
    const opts = ctlStageOptions(lv, stages, maxOpt);
    const card = document.createElement('div');
    card.className = 'ctl-rule';
    card.dataset.rule = String(idx);

    const head = document.createElement('div');
    head.className = 'ctl-rule-head';
    const title = document.createElement('span');
    title.className = 'ctl-rule-title';
    title.textContent = '规则 ' + (idx + 1);
    const prio = document.createElement('span');
    prio.className = 'ctl-rule-prio';
    prio.textContent = '靠前优先';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'ctl-rule-del';
    del.title = '删除这条规则';
    del.innerHTML = '<svg class="icon"><use href="#i-trash"></use></svg>';
    del.addEventListener('click', function () { removeCollectorRule(idx); });
    head.appendChild(title);
    if (idx > 0) head.appendChild(prio);
    head.appendChild(del);
    card.appendChild(head);

    /* 阶段范围：阶段 [from] ～ [to] */
    const rangeRow = document.createElement('div');
    rangeRow.className = 'ctl-rule-row';
    const rl = document.createElement('span');
    rl.className = 'ctl-rule-label';
    rl.textContent = '阶段';
    const fromWrap = ctlSelectEl(opts, rule.from, '起始阶段', function (v) {
      updateCollectorRule(idx, { from: parseInt(v, 10) }, true);
    });
    const tilde = document.createElement('span');
    tilde.className = 'ctl-tilde';
    tilde.textContent = '～';
    const toWrap = ctlSelectEl(opts, rule.to, '结束阶段', function (v) {
      updateCollectorRule(idx, { to: parseInt(v, 10) }, true);
    });
    rangeRow.appendChild(rl);
    rangeRow.appendChild(fromWrap);
    rangeRow.appendChild(tilde);
    rangeRow.appendChild(toWrap);
    card.appendChild(rangeRow);

    /* 策略 */
    const modeRow = document.createElement('div');
    modeRow.className = 'ctl-rule-row';
    const ml = document.createElement('span');
    ml.className = 'ctl-rule-label';
    ml.textContent = '策略';
    const modeWrap = ctlSelectEl([
      { value: 'max', label: '最多钉子（最简单）' },
      { value: 'weight', label: '按数量加权' }
    ], rule.mode, '选色策略', function (v) {
      updateCollectorRule(idx, { mode: v }, true);
    });
    modeWrap.classList.add('grow');
    modeRow.appendChild(ml);
    modeRow.appendChild(modeWrap);
    card.appendChild(modeRow);

    /* 参考钉子颜色的概率：拖动时只更新数值与说明，松手（change）才写入历史 */
    const probRow = document.createElement('div');
    probRow.className = 'ctl-prob-row';
    const pl = document.createElement('span');
    pl.className = 'ctl-rule-label';
    pl.textContent = '概率';
    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '5';
    range.value = String(rule.prob);
    range.setAttribute('aria-label', '参考钉子颜色生成的概率');
    setRangeFill(range);
    const out = document.createElement('output');
    out.className = 'ctl-prob-val';
    out.textContent = rule.prob + '%';
    probRow.appendChild(pl);
    probRow.appendChild(range);
    probRow.appendChild(out);
    card.appendChild(probRow);

    const preview = document.createElement('div');
    preview.className = 'ctl-preview';
    const refreshPreview = function () {
      const p = collectorRulePreview(lv, rule, stages);
      preview.className = 'ctl-preview' + (p.tone ? ' ' + p.tone : '');
      preview.textContent = p.text;
    };
    refreshPreview();
    card.appendChild(preview);

    range.addEventListener('input', function () {
      rule.prob = NF.clamp(Math.round(parseFloat(range.value) || 0), 0, 100);
      out.textContent = rule.prob + '%';
      setRangeFill(range);
      refreshPreview();
    });
    range.addEventListener('change', function () {
      commitHistory();
      renderCollectorPanel();
    });
    return card;
  }

  function renderCollectorPanel() {
    const lv = level();
    if (!lv || !els.ctlStages || !els.ctlRules) return;
    const cfg = collectorCfg(lv);
    const rules = cfg.rules;
    const stages = NF.collectorStages(lv);

    if (els.ctlCountBadge) {
      els.ctlCountBadge.textContent = rules.length ? ('共 ' + rules.length + ' 条规则') : '未配置 · 纯随机';
    }
    if (els.ctlLimitBadge) {
      els.ctlLimitBadge.textContent = cfg.limits.length ? ('共 ' + cfg.limits.length + ' 条限制') : '不限制';
    }
    if (els.btnAddRule) {
      els.btnAddRule.disabled = rules.length >= NF.COLLECTOR_MAX_RULES;
    }

    /* 3 枚一组校验：总钉子数必须是 3 的倍数，试玩时每种颜色的钉子总数也才会都是 3 的倍数 */
    if (els.ctlTriple) {
      let nailCount = 0;
      stages.forEach(function (st) { nailCount += st.nails.length; });
      if (!nailCount) {
        els.ctlTriple.className = 'ctl-check hidden';
        els.ctlTriple.textContent = '';
      } else if (nailCount % 3 === 0) {
        els.ctlTriple.className = 'ctl-check ok';
        els.ctlTriple.textContent = '钉子总数 ' + nailCount + ' 枚 ✓ 是 3 的倍数：试玩时每种颜色的钉子都按 3 枚一组分配，最后一枚钉子会刚好填满最后一只采集器并过关。';
      } else {
        const add = 3 - (nailCount % 3);
        els.ctlTriple.className = 'ctl-check warn';
        els.ctlTriple.textContent = '钉子总数 ' + nailCount + ' 枚，不是 3 的倍数：再加 ' + add + ' 枚（或删 ' + (nailCount % 3) + ' 枚）才能让每种颜色都按 3 枚一组分配，最后一枚钉子刚好填满最后一只采集器。';
      }
    }

    /* 阶段一览：按游玩顺序列出有钉子的图层、钉子数量与生效规则 */
    els.ctlStages.innerHTML = '';
    if (!stages.length) {
      const em = document.createElement('div');
      em.className = 'ctl-empty small';
      em.textContent = '关卡里还没有钉子。放好钉子后，这里会按游玩顺序（最上层最先拆）列出各个阶段。';
      els.ctlStages.appendChild(em);
    } else {
      stages.forEach(function (st) {
        const ruleIdx = rules.findIndex(function (r) { return st.stage >= r.from && st.stage <= r.to; });
        const rule = ruleIdx >= 0 ? rules[ruleIdx] : null;
        const row = document.createElement('div');
        row.className = 'ctl-stage';
        const badge = document.createElement('span');
        badge.className = 'ctl-stage-badge';
        badge.textContent = '阶段 ' + st.stage;
        const main = document.createElement('div');
        main.className = 'ctl-stage-main';
        const nm = document.createElement('div');
        nm.className = 'ctl-stage-name';
        nm.textContent = NF.layerLabel(lv, st.layer);
        const meta = document.createElement('div');
        meta.className = 'ctl-stage-meta';
        const limit = NF.collectorColorLimitFor(lv, st.stage);
        let metaText = st.nails.length + ' 枚钉子';
        /* 「开局可点击」只对阶段 1 有意义（其它阶段开始时上层木板早已落下/拆掉） */
        if (st.stage === 1) {
          const clickable = NF.stageClickableNails(lv, st.nails).length;
          if (clickable < st.nails.length) metaText += '（开局可点 ' + clickable + ' 枚）';
        }
        metaText += limit < NF.NAIL_COLORS.length ? (' · 最多 ' + limit + ' 种颜色') : ' · 颜色随机';
        meta.textContent = metaText;
        main.appendChild(nm);
        main.appendChild(meta);
        const tag = document.createElement('span');
        tag.className = 'ctl-stage-tag' + (rule ? ' on' : '');
        tag.textContent = rule ? ('规则 ' + (ruleIdx + 1) + ' · ' + ctlModeLabel(rule.mode)) : '纯随机';
        row.appendChild(badge);
        row.appendChild(main);
        row.appendChild(tag);
        els.ctlStages.appendChild(row);
      });
    }

    /* 规则卡片 */
    els.ctlRules.innerHTML = '';
    if (!rules.length) {
      const em = document.createElement('div');
      em.className = 'ctl-empty';
      const t = document.createElement('div');
      t.textContent = '还没有规则：试玩时两只采集器从 7 种颜色里纯随机生成。';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mini-btn ctl-preset';
      b.textContent = '阶段 1 用最多钉子（最简单）';
      b.title = '一键添加：阶段 1 必定分出 3 的倍数枚主色（≥6 枚即可消掉两只采集器），两只采集器都用最多的颜色';
      b.disabled = !stages.length;
      b.addEventListener('click', function () {
        addCollectorRule({ from: 1, to: 1, mode: 'max', prob: 100 });
      });
      em.appendChild(t);
      em.appendChild(b);
      els.ctlRules.appendChild(em);
    } else {
      rules.forEach(function (rule, idx) {
        els.ctlRules.appendChild(buildRuleCard(lv, stages, rule, idx));
      });
    }

    /* 每层出现颜色数（累计上限） */
    if (els.ctlLimits) {
      els.ctlLimits.innerHTML = '';
      if (!cfg.limits.length) {
        const em = document.createElement('div');
        em.className = 'ctl-empty small';
        em.textContent = '不限制：每个阶段的钉子都从 7 种颜色里随机。';
        els.ctlLimits.appendChild(em);
      } else {
        cfg.limits.forEach(function (lim, idx) {
          els.ctlLimits.appendChild(buildLimitCard(lv, stages, lim, idx));
        });
      }
    }
    if (els.btnAddLimit) {
      els.btnAddLimit.disabled = cfg.limits.length >= NF.COLLECTOR_MAX_LIMITS;
    }
  }

  function bindCollectorEvents() {
    if (els.btnAddRule) {
      els.btnAddRule.addEventListener('click', function () { addCollectorRule(); });
    }
    if (els.btnAddLimit) {
      els.btnAddLimit.addEventListener('click', function () { addCollectorLimit(); });
    }
  }

  function setSaveChip(state) {
    els.saveChip.classList.toggle('saving', state === 'saving');
    els.saveChip.classList.toggle('error', state === 'error');
    els.saveChipText.textContent =
      state === 'saving' ? '保存中…' :
      state === 'error' ? '本地存储不可用' : '已保存';
  }

  function saveNow(silent) {
    const lv = level();
    const ok = NF.saveProject(App.project, lv ? lv.id : null);
    setSaveChip(ok ? 'saved' : 'error');
    if (!ok) {
      els.storageNote.textContent = '本地存储不可用，请及时导出 JSON 备份。';
      if (!silent) toast('本地存储不可用，建议导出 JSON 备份', 'error');
    }
    return ok;
  }

  function scheduleAutosave() {
    if (!App.project) return;
    setSaveChip('saving');
    clearTimeout(App.saveTimer);
    App.saveTimer = setTimeout(function () { saveNow(true); }, 380);
  }

  function toast(msg, type) {
    type = type || 'ok';
    const t = document.createElement('div');
    t.className = 'toast ' + type;
    const ico = document.createElement('span');
    ico.className = 't-ico';
    if (type === 'ok') {
      ico.innerHTML = '<svg class="icon"><use href="#i-check"></use></svg>';
    } else {
      ico.innerHTML = '<b style="font-size:11px;line-height:1">' + (type === 'warn' ? '!' : '×') + '</b>';
    }
    t.appendChild(ico);
    const span = document.createElement('span');
    span.textContent = msg;
    t.appendChild(span);
    els.toastWrap.appendChild(t);
    while (els.toastWrap.children.length > 3) {
      els.toastWrap.removeChild(els.toastWrap.firstChild);
    }
    setTimeout(function () {
      t.classList.add('out');
      setTimeout(function () { t.remove(); }, 240);
    }, 2600);
  }

  function setTool(tool) {
    App.tool = tool;
    document.querySelectorAll('.tool').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    ['select', 'plank', 'nail', 'anchor', 'eraser'].forEach(function (t) {
      els.stage.classList.toggle('tool-' + t, t === tool);
    });
    App.hover = null;
    updateHint();
    updateCursor();
    updateShapeSection();
  }

  function updateHint() {
    if (App.playing) {
      const lv = level();
      els.toolHint.textContent = (lv && lv.winMode === 'nails')
        ? '试玩中 · 同色钉子进采集器，异色进额外采集槽 · 拔光钉子并清空采集槽即通关 · 按住圆形底板滑动旋转'
        : '试玩中 · 同色钉子进采集器，异色进额外采集槽 · 拆光钉子并让木板落入回收线 · 按住圆形底板滑动旋转';
      return;
    }
    const hints = {
      select: '点击选择 · 拖动移动 · Shift 加选 · 空白处拖框选（仅当前编辑层）',
      plank: '拖动绘制木板 · 单击放置 · 可选 12 种内置形状或自定义形状',
      nail: '点击放置钉子 · 只作用于当前编辑层（同层木板/平台）· 钉在重叠处 = 连接同层部件',
      anchor: '拖动绘制固定平台 · 平台不会被拔钉或重力影响',
      eraser: '点击删除当前编辑层最上层的对象'
    };
    els.toolHint.textContent = hints[App.tool] || '';
  }

  function updateCounts() {
    const lv = level();
    if (!lv) return;
    let p = 0, a = 0, n = 0;
    for (let i = 0; i < lv.objects.length; i++) {
      const o = lv.objects[i];
      if (o.type === 'plank') p++;
      else if (o.type === 'anchor') a++;
      else if (o.type === 'nail') n++;
    }
    els.countText.textContent = '木板 ' + p + ' · 平台 ' + a + ' · 钉子 ' + n;
    els.emptyHint.classList.toggle('hidden', lv.objects.length > 0 || App.playing);
    rebuildLayerPanel();
    renderCollectorPanel();
  }

  function updateStatusMode() {
    if (App.playing) {
      els.playStateText.textContent = '试玩模式';
    } else {
      const count = layerCount();
      els.playStateText.textContent = count > 1
        ? ('编辑模式 · 第 ' + (curLayer() + 1) + ' 层')
        : '编辑模式';
    }
    updateHint();
  }

  function updateCursor() {
    const c = els.canvas;
    if (App.pan) { c.style.cursor = 'grabbing'; return; }
    if (App.spaceDown) { c.style.cursor = 'grab'; return; }
    if (App.playing) { c.style.cursor = 'default'; return; }

    const h = App.hover;
    if (h) {
      if (h.kind === 'rotate') { c.style.cursor = 'alias'; return; }
      if (h.kind === 'handle') {
        c.style.cursor = (h.corner === 0 || h.corner === 2) ? 'nwse-resize' : 'nesw-resize';
        return;
      }
      if (h.kind === 'line') { c.style.cursor = 'ns-resize'; return; }
      if (h.kind === 'nail' || h.kind === 'plank' || h.kind === 'anchor') {
        c.style.cursor = App.tool === 'select' ? (h.kind === 'nail' ? 'pointer' : 'move')
          : App.tool === 'eraser' ? 'cell' : 'crosshair';
        return;
      }
    }
    c.style.cursor = App.tool === 'select' ? 'default' : App.tool === 'eraser' ? 'cell' : 'crosshair';
  }

  /* ---------------- 历史记录 ---------------- */

  function snapshot() {
    return { levels: NF.clone(App.project.levels), shapes: NF.clone(shapeLib()), index: App.levelIndex };
  }

  function commitHistory() {
    if (!App.project) return;
    const snap = snapshot();
    const json = JSON.stringify(snap);
    const current = App.history.stack[App.history.index];
    if (current && JSON.stringify(current) === json) {
      scheduleAutosave();
      return;
    }
    App.history.stack = App.history.stack.slice(0, App.history.index + 1);
    App.history.stack.push(snap);
    if (App.history.stack.length > 80) App.history.stack.shift();
    App.history.index = App.history.stack.length - 1;
    updateHistoryButtons();
    scheduleAutosave();
  }

  function initHistory() {
    App.history.stack = [snapshot()];
    App.history.index = 0;
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    els.btnUndo.disabled = App.history.index <= 0;
    els.btnRedo.disabled = App.history.index >= App.history.stack.length - 1;
  }

  function undo() {
    if (App.history.index <= 0) return;
    App.history.index--;
    applySnapshot(App.history.stack[App.history.index]);
    toast('已撤销', 'warn');
  }

  function redo() {
    if (App.history.index >= App.history.stack.length - 1) return;
    App.history.index++;
    applySnapshot(App.history.stack[App.history.index]);
    toast('已重做', 'warn');
  }

  function applySnapshot(snap) {
    const curLv = level();
    const curId = curLv ? curLv.id : null;
    const idsNow = App.project.levels.map(function (l) { return l.id; }).join('|');
    const restored = NF.clone(snap.levels);
    const idsSnap = restored.map(function (l) { return l.id; }).join('|');
    App.project.levels = restored;
    App.project.shapes = NF.clone(Array.isArray(snap.shapes) ? snap.shapes : []);
    let idx = NF.clamp(snap.index || 0, 0, App.project.levels.length - 1);
    /* 只是编辑了关卡内容（关卡列表没变）时，撤销/重做后停留在当前正在看的关卡，
     * 避免在别的关卡按 Ctrl+Z 被莫名带回旧关卡；增删/复制关卡时仍回到快照记录的关卡 */
    if (idsNow === idsSnap && curId) {
      const same = App.project.levels.findIndex(function (l) { return l.id === curId; });
      if (same >= 0) idx = same;
    }
    App.levelIndex = idx;
    App.selection.clear();
    App.hover = null;
    App.drag = null;
    App.marquee = null;
    syncActiveLayer();
    refreshUI();
    fitView();
    scheduleAutosave();
  }

  /* ---------------- 关卡管理 ---------------- */

  function rebuildLevelSelect() {
    const sel = els.levelSelect;
    sel.innerHTML = '';
    App.project.levels.forEach(function (lv, i) {
      const opt = document.createElement('option');
      opt.value = lv.id;
      opt.textContent = (i + 1) + '. ' + lv.name;
      sel.appendChild(opt);
    });
    const cur = level();
    if (cur) sel.value = cur.id;
  }

  function nextLevelName() {
    return '关卡 ' + (App.project.levels.length + 1);
  }

  function addLevel() {
    const lv = NF.createLevel({ name: nextLevelName() });
    App.project.levels.splice(App.levelIndex + 1, 0, lv);
    App.levelIndex++;
    App.selection.clear();
    syncActiveLayer();
    rebuildLevelSelect();
    fillLevelFields();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    commitHistory();
    fitView();
    toast('已新建「' + lv.name + '」');
  }

  function duplicateLevel() {
    const src = NF.clone(level());
    src.id = NF.uid('lv');
    src.name = (src.name + ' 副本').slice(0, 40);
    src.objects.forEach(function (o) {
      o.id = NF.uid(o.type === 'plank' ? 'k' : o.type === 'anchor' ? 'a' : 'n');
    });
    App.project.levels.splice(App.levelIndex + 1, 0, src);
    App.levelIndex++;
    App.selection.clear();
    syncActiveLayer();
    rememberActiveLayer();
    rebuildLevelSelect();
    fillLevelFields();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    commitHistory();
    fitView();
    toast('已复制为「' + src.name + '」');
  }

  async function deleteLevel() {
    if (App.project.levels.length <= 1) {
      toast('至少保留一个关卡', 'warn');
      return;
    }
    const lv = level();
    const ok = await askConfirm({
      title: '删除关卡',
      text: '确定删除「' + lv.name + '」？删除后可以用 Ctrl+Z 撤销恢复。',
      okText: '删除'
    });
    if (!ok) return;
    App.project.levels.splice(App.levelIndex, 1);
    App.levelIndex = Math.min(App.levelIndex, App.project.levels.length - 1);
    App.selection.clear();
    syncActiveLayer();
    rebuildLevelSelect();
    fillLevelFields();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    commitHistory();
    fitView();
    toast('关卡已删除');
  }

  /* ---------------- 试玩木板配色（关卡数据 level.plankPalette） ----------------
   * 试玩时每层木板从配色列表里随机取色；只保留 1 种就是整关都用这个颜色。
   * 配色列表可以是任意合法 HEX 颜色（1～NF.PLANK_PALETTE_MAX 种）：点色块用 PS 风格拾色器改色，
   * 「＋」添加新颜色，「×」移除（至少保留 1 种），「恢复默认」= 默认 8 个糖果色。
   * 编辑器里木板仍按各自的颜色显示（v1.6 起不再是固定 8 选 N 的开关组）。 */
  function isDefaultPlankPalette(pal) {
    const full = NF.PLANK_COLORS;
    if (pal.length !== full.length) return false;
    for (let i = 0; i < full.length; i++) {
      if (pal[i] !== full[i]) return false;
    }
    return true;
  }

  /* 当前关卡的配色列表：只取合法 HEX（大写去重，最多 NF.PLANK_PALETTE_MAX 种）；没有时 = 默认 8 个糖果色 */
  function levelPlankPalette(lv) {
    const full = NF.PLANK_COLORS;
    const want = lv && Array.isArray(lv.plankPalette) ? lv.plankPalette : [];
    const out = [];
    for (let i = 0; i < want.length && out.length < NF.PLANK_PALETTE_MAX; i++) {
      const hex = normHex(want[i]);
      if (hex && out.indexOf(hex) < 0) out.push(hex);
    }
    return out.length ? out : full.slice();
  }

  function writePlankPalette(lv, arr) {
    if (!lv) return;
    lv.plankPalette = NF.normalizePlankPalette(arr);
    syncPlankPaletteUI();
    commitHistory();
  }

  function syncPlankPaletteUI() {
    const row = els.plankPaletteRow;
    if (!row) return;
    const lv = level();
    const pal = levelPlankPalette(lv);
    row.innerHTML = '';

    pal.forEach(function (color, idx) {
      const chip = document.createElement('div');
      chip.className = 'pal-chip';

      /* 色块本体：点击打开拾色器修改这一项 */
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.dataset.color = color;
      b.style.background = 'linear-gradient(180deg, ' + NF.shade(color, 0.16) + ', ' + color + ')';
      b.title = color + ' · 点击用拾色器修改';
      b.setAttribute('aria-label', '修改试玩木板配色 ' + color);
      b.addEventListener('click', function () {
        openColorPicker({
          color: color,
          title: '修改试玩木板颜色',
          subtitle: '第 ' + (idx + 1) + ' / ' + pal.length + ' 种 · 试玩时每层木板从配色列表里随机取色',
          presets: NF.PLANK_COLORS.concat(pal),
          deleteText: pal.length > 1 ? '移除此颜色' : '',
          onPick: function (hex) {
            const cur = levelPlankPalette(level());
            cur[Math.min(idx, cur.length - 1)] = hex;
            writePlankPalette(level(), cur);
          },
          onDelete: pal.length > 1 ? function () {
            const cur = levelPlankPalette(level());
            if (cur.length <= 1) return;
            cur.splice(Math.min(idx, cur.length - 1), 1);
            writePlankPalette(level(), cur);
          } : null
        });
      });
      chip.appendChild(b);

      /* 右上角「×」移除（至少保留 1 种） */
      if (pal.length > 1) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'pal-del';
        del.title = '移除这个颜色';
        del.setAttribute('aria-label', '移除颜色 ' + color);
        del.innerHTML = '<svg class="icon"><use href="#i-close"/></svg>';
        del.addEventListener('click', function (ev) {
          ev.stopPropagation();
          const cur = levelPlankPalette(level());
          if (cur.length <= 1) {
            toast('至少保留一种木板颜色', 'warn');
            return;
          }
          cur.splice(Math.min(idx, cur.length - 1), 1);
          writePlankPalette(level(), cur);
        });
        chip.appendChild(del);
      }
      row.appendChild(chip);
    });

    /* 末尾「＋」：用拾色器添加任意颜色，最多 NF.PLANK_PALETTE_MAX 种 */
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'swatch swatch-custom pal-add';
    add.title = '添加一种颜色（用拾色器自选，最多 ' + NF.PLANK_PALETTE_MAX + ' 种）';
    add.setAttribute('aria-label', '添加试玩木板颜色');
    add.textContent = '+';
    add.addEventListener('click', function () {
      const cur = levelPlankPalette(level());
      if (cur.length >= NF.PLANK_PALETTE_MAX) {
        toast('最多 ' + NF.PLANK_PALETTE_MAX + ' 种木板配色', 'warn');
        return;
      }
      /* 默认候选色：优先给一个还没用过的糖果色，用完了就按当前数量转个色相 */
      let seed = null;
      for (let i = 0; i < NF.PLANK_COLORS.length; i++) {
        if (cur.indexOf(NF.PLANK_COLORS[i]) < 0) { seed = NF.PLANK_COLORS[i]; break; }
      }
      if (!seed) seed = hsvToHex((cur.length * 47) % 360, 0.62, 0.9);
      openColorPicker({
        color: seed,
        title: '添加试玩木板颜色',
        subtitle: '新颜色会加入配色列表（当前 ' + cur.length + ' / ' + NF.PLANK_PALETTE_MAX + ' 种）',
        presets: NF.PLANK_COLORS.concat(cur),
        onPick: function (hex) {
          const now = levelPlankPalette(level());
          if (now.length >= NF.PLANK_PALETTE_MAX) {
            toast('最多 ' + NF.PLANK_PALETTE_MAX + ' 种木板配色', 'warn');
            return;
          }
          now.push(hex);
          writePlankPalette(level(), now);
        }
      });
    });
    row.appendChild(add);

    const def = isDefaultPlankPalette(pal);
    if (els.plankPaletteVal) {
      els.plankPaletteVal.textContent = pal.length === 1
        ? '1 种颜色 · ' + pal[0]
        : pal.length + ' 种颜色' + (def ? ' · 默认' : '');
    }
    if (els.btnPlankPaletteReset) els.btnPlankPaletteReset.disabled = def;
  }

  function fillLevelFields() {
    const lv = level();
    if (!lv) return;
    els.inpName.value = lv.name;
    els.inpWinMode.value = lv.winMode;
    els.inpGravity.value = lv.gravity;
    els.gravVal.textContent = Number(lv.gravity).toFixed(1) + '×';
    els.inpClearY.value = lv.clearY;
    els.inpClearY.max = lv.height;
    els.inpGrid.value = lv.grid;
    els.inpWidth.value = lv.width;
    els.inpHeight.value = lv.height;
    els.inpSnap.checked = !!lv.snap;
    setRangeFill(els.inpGravity);
    if (els.inpNailScale) {
      const sc = NF.nailScaleOf(lv);
      els.inpNailScale.value = sc;
      els.nailScaleVal.textContent = sc.toFixed(1) + '×';
      setRangeFill(els.inpNailScale);
    }
    if (els.inpPlankAlpha) {
      els.inpPlankAlpha.value = R.PLANK_ALPHA;
      els.plankAlphaVal.textContent = Math.round(R.PLANK_ALPHA * 100) + '%';
      setRangeFill(els.inpPlankAlpha);
    }
    if (els.inpPlankOutline) {
      els.inpPlankOutline.value = R.PLANK_OUTLINE;
      els.plankOutlineVal.textContent = Number(R.PLANK_OUTLINE).toFixed(1) + 'px';
      setRangeFill(els.inpPlankOutline);
    }
    syncPlankPaletteUI();
    els.btnUndo.disabled = App.history.index <= 0;
    els.btnRedo.disabled = App.history.index >= App.history.stack.length - 1;
  }

  function refreshUI() {
    if (!App.project || !level()) return;
    syncActiveLayer();
    rebuildLevelSelect();
    fillLevelFields();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    updateHistoryButtons();
  }

  function setRangeFill(input) {
    if (!input) return;
    const min = parseFloat(input.min) || 0;
    const max = parseFloat(input.max) || 100;
    const v = parseFloat(input.value) || 0;
    const p = NF.clamp(((v - min) / (max - min)) * 100, 0, 100);
    input.style.setProperty('--fill', p + '%');
  }

  /* ---------------- 视图 ---------------- */

  function fitView() {
    const lv = level();
    if (!lv) return;
    const vp = App.viewport;
    const m = Math.min(70, Math.max(24, Math.min(vp.w, vp.h) * 0.07));
    const s = Math.min((vp.w - m * 2) / lv.width, (vp.h - m * 2) / lv.height);
    App.view.scale = NF.clamp(s, 0.08, 4);
    App.view.panX = (vp.w - lv.width * App.view.scale) / 2;
    App.view.panY = (vp.h - lv.height * App.view.scale) / 2;
    App.viewManual = false;
    updateZoomText();
  }

  /* 试玩时把竖屏画布放进 HUD 与采集器下方的可视区域；视图只做平移 / 缩放，始终保持正立、大小固定：
   * 旋转只发生在圆形底板上的平台 / 木板 / 钉子上（见 Play.render），纸面、回收线、界面都不跟着转，
   * 所以这里不再按角度重新适配，底板转多少度画面都不会缩放或倾斜 */
  function fitPlayView() {
    const lv = level();
    if (!lv) return;
    const vp = App.viewport;
    const L = NF.Play && NF.Play.layout ? NF.Play.layout(vp) : null;
    const top = L ? Math.min(L.bottom + 12, vp.h * 0.42) : 24;
    const m = 14;
    const availH = Math.max(60, vp.h - top - m);
    const s = Math.min((vp.w - m * 2) / lv.width, availH / lv.height);
    App.view.scale = NF.clamp(s, 0.08, 4);
    App.view.panX = vp.w / 2 - (lv.width / 2) * App.view.scale;
    App.view.panY = top + availH / 2 - (lv.height / 2) * App.view.scale;
    updateZoomText();
  }

  function updateZoomText() {
    els.zoomText.textContent = Math.round(App.view.scale * 100) + '%';
  }

  function zoomAt(factor, sx, sy) {
    const v = App.view;
    const ns = NF.clamp(v.scale * factor, 0.15, 4.5);
    const wx = (sx - v.panX) / v.scale;
    const wy = (sy - v.panY) / v.scale;
    v.scale = ns;
    v.panX = sx - wx * ns;
    v.panY = sy - wy * ns;
    App.viewManual = true;
    updateZoomText();
  }

  function zoomBy(factor) {
    zoomAt(factor, App.viewport.w / 2, App.viewport.h / 2);
  }

  function resizeCanvas() {
    const rect = els.stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    App.viewport.w = Math.max(1, rect.width);
    App.viewport.h = Math.max(1, rect.height);
    App.viewport.dpr = dpr;
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (els.canvas.width !== cw) els.canvas.width = cw;
    if (els.canvas.height !== ch) els.canvas.height = ch;
    if (!App.initialized || !App.viewManual) {
      if (App.playing) fitPlayView();
      else fitView();
    }
    if (!App.initialized) App.initialized = true;
  }

  /* ---------------- 弹窗 ---------------- */

  function openHelp() {
    els.helpDontShow.checked = App.ui.helpSeen !== false;
    els.helpModal.classList.remove('hidden');
  }

  function closeHelp() {
    els.helpModal.classList.add('hidden');
    App.ui.helpSeen = els.helpDontShow.checked;
    NF.saveUI(App.ui);
  }

  function askConfirm(opts) {
    els.confirmTitle.textContent = opts.title || '确认操作';
    els.confirmText.textContent = opts.text || '';
    els.confirmOk.textContent = opts.okText || '确定';
    els.confirmModal.classList.remove('hidden');
    return new Promise(function (resolve) {
      App.confirmResolver = resolve;
    });
  }

  function resolveConfirm(val) {
    els.confirmModal.classList.add('hidden');
    const r = App.confirmResolver;
    App.confirmResolver = null;
    if (r) r(val);
  }

  /* ---------------- PS 风格拾色器（色相条 + 饱和度/明度方块 + HEX / RGB + 新旧色对比） ----------------
   * openColorPicker(opts) 打开：opts = { color, title, subtitle, presets, deleteText, onPick(hex), onDelete }
   * 「确定」/ 回车 → 回调 onPick(hex)；「取消」/ Esc / 点遮罩 → 直接关闭不回调；
   * 可选的「移除此颜色」→ 关闭后回调 onDelete（由调用方决定删什么）。 */

  const cpState = { open: false, h: 200, s: 1, v: 1, hex: '#45AEEA', orig: '#45AEEA', drag: null };
  let cpDone = null;
  let cpDeleteFn = null;

  function normHex(v) {
    let s = String(v || '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(s)) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-f]{6}$/i.test(s)) return null;
    return '#' + s.toUpperCase();
  }
  function hexToRgb(hex) {
    const h = normHex(hex);
    if (!h) return null;
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(r, g, b) {
    const c = function (x) {
      const n = Math.max(0, Math.min(255, Math.round(Number(x) || 0)));
      return ('0' + n.toString(16)).slice(-2);
    };
    return ('#' + c(r) + c(g) + c(b)).toUpperCase();
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 1e-6) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [h, mx <= 1e-6 ? 0 : d / mx, mx];
  }
  function hsvToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function hsvToHex(h, s, v) {
    const c = hsvToRgb(h, s, v);
    return rgbToHex(c[0], c[1], c[2]);
  }
  App.colorUtils = { normHex: normHex, hexToRgb: hexToRgb, rgbToHex: rgbToHex, rgbToHsv: rgbToHsv, hsvToRgb: hsvToRgb, hsvToHex: hsvToHex };

  function drawColorPicker() {
    const sv = els.cpSV, hue = els.cpHue;
    if (!sv || !hue) return;
    const sctx = sv.getContext('2d'), hctx = hue.getContext('2d');
    const sw = sv.width, sh = sv.height, hw = hue.width, hh = hue.height;
    const k = sw / 300;   /* 画布内部分辨率 600×380 / 600×32，游标尺寸按 300 逻辑宽度缩放 */
    /* 饱和度 / 明度方块：底 = 纯色相，横向叠白（饱和度 0→1），纵向叠黑（明度 1→0） */
    sctx.fillStyle = hsvToHex(cpState.h, 1, 1);
    sctx.fillRect(0, 0, sw, sh);
    const gw = sctx.createLinearGradient(0, 0, sw, 0);
    gw.addColorStop(0, 'rgba(255,255,255,1)');
    gw.addColorStop(1, 'rgba(255,255,255,0)');
    sctx.fillStyle = gw;
    sctx.fillRect(0, 0, sw, sh);
    const gb = sctx.createLinearGradient(0, 0, 0, sh);
    gb.addColorStop(0, 'rgba(0,0,0,0)');
    gb.addColorStop(1, 'rgba(0,0,0,1)');
    sctx.fillStyle = gb;
    sctx.fillRect(0, 0, sw, sh);
    /* 色相条：红 → 黄 → 绿 → 青 → 蓝 → 紫 → 红 */
    const gh = hctx.createLinearGradient(0, 0, hw, 0);
    for (let i = 0; i <= 6; i++) gh.addColorStop(i / 6, hsvToHex(i * 60, 1, 1));
    hctx.fillStyle = gh;
    hctx.fillRect(0, 0, hw, hh);
    /* 游标：SV 方块上的双色圆环 + 色相条上的竖条 */
    const cx = cpState.s * sw, cy = (1 - cpState.v) * sh;
    sctx.beginPath();
    sctx.arc(cx, cy, 8 * k, 0, NF.TAU);
    sctx.lineWidth = 3 * k;
    sctx.strokeStyle = 'rgba(0,0,0,.65)';
    sctx.stroke();
    sctx.beginPath();
    sctx.arc(cx, cy, 8 * k, 0, NF.TAU);
    sctx.lineWidth = 2 * k;
    sctx.strokeStyle = '#fff';
    sctx.stroke();
    const hx = (cpState.h / 360) * hw;
    const barW = 6 * k;
    hctx.fillStyle = '#fff';
    hctx.fillRect(hx - barW / 2, 1, barW, hh - 2);
    hctx.strokeStyle = 'rgba(0,0,0,.7)';
    hctx.lineWidth = 1 * k;
    hctx.strokeRect(hx - barW / 2, 1, barW, hh - 2);
  }

  function syncColorPicker(readable) {
    const hex = cpState.hex;
    els.cpNew.style.background = hex;
    els.cpOld.style.background = cpState.orig;
    if (readable !== 'hex') els.cpHex.value = hex;
    if (readable !== 'rgb') {
      const rgb = hexToRgb(hex);
      els.cpR.value = rgb[0];
      els.cpG.value = rgb[1];
      els.cpB.value = rgb[2];
    }
    els.cpHsv.textContent = 'H ' + Math.round(cpState.h) + '° · S ' + Math.round(cpState.s * 100) + '% · V ' + Math.round(cpState.v * 100) + '%';
    drawColorPicker();
  }

  function setPickerHsv(h, s, v, readable) {
    cpState.h = ((h % 360) + 360) % 360;
    cpState.s = NF.clamp(s, 0, 1);
    cpState.v = NF.clamp(v, 0, 1);
    cpState.hex = hsvToHex(cpState.h, cpState.s, cpState.v);
    syncColorPicker(readable);
  }

  function setPickerHex(hex, readable) {
    const n = normHex(hex);
    if (!n) return false;
    const rgb = hexToRgb(n);
    const hsv = rgbToHsv(rgb[0], rgb[1], rgb[2]);
    cpState.hex = n;
    /* 灰阶 / 纯黑（S=0）时保留原来的色相，避免拖动明度到 0 后色相条跳回 0° */
    if (hsv[1] > 1e-4) cpState.h = hsv[0];
    cpState.s = hsv[1];
    cpState.v = hsv[2];
    syncColorPicker(readable);
    return true;
  }

  function openColorPicker(opts) {
    opts = opts || {};
    const start = normHex(opts.color) || '#45AEEA';
    cpState.orig = start;
    cpDone = typeof opts.onPick === 'function' ? opts.onPick : null;
    cpDeleteFn = typeof opts.onDelete === 'function' ? opts.onDelete : null;
    els.cpTitle.textContent = opts.title || '选择颜色';
    els.cpSub.textContent = opts.subtitle || '拖动方块和色相条，或直接输入 HEX / RGB';
    els.cpDelete.classList.toggle('hidden', !cpDeleteFn);
    els.cpDelete.textContent = opts.deleteText || '移除此颜色';
    /* 常用色（去重、跳过非法值） */
    els.cpPresets.innerHTML = '';
    const presets = Array.isArray(opts.presets) && opts.presets.length ? opts.presets : NF.PLANK_COLORS;
    const seen = {};
    presets.forEach(function (c) {
      const hex = normHex(c);
      if (!hex || seen[hex]) return;
      seen[hex] = true;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.style.background = 'linear-gradient(180deg, ' + NF.shade(hex, 0.16) + ', ' + hex + ')';
      b.title = hex;
      b.setAttribute('aria-label', '使用颜色 ' + hex);
      b.addEventListener('click', function () { setPickerHex(hex, null); });
      els.cpPresets.appendChild(b);
    });
    /* 初始状态 */
    cpState.h = 200; cpState.s = 1; cpState.v = 1; cpState.drag = null;
    setPickerHex(start, null);
    els.colorPickerModal.classList.remove('hidden');
    cpState.open = true;
    requestAnimationFrame(drawColorPicker);
  }

  function closeColorPicker(result) {
    if (!cpState.open) return;
    cpState.open = false;
    cpState.drag = null;
    els.colorPickerModal.classList.add('hidden');
    const done = cpDone;
    cpDone = null;
    cpDeleteFn = null;
    if (result && done) done(result);
  }

  function bindColorPickerEvents() {
    const modal = els.colorPickerModal;
    if (!modal) return;
    const sv = els.cpSV, hue = els.cpHue;

    const svAt = function (e) {
      const r = sv.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const s = NF.clamp((e.clientX - r.left) / r.width, 0, 1);
      const v = NF.clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
      setPickerHsv(cpState.h, s, v, null);
    };
    const hueAt = function (e) {
      const r = hue.getBoundingClientRect();
      if (!r.width) return;
      let h = NF.clamp((e.clientX - r.left) / r.width, 0, 1) * 360;
      if (h >= 360) h = 0;
      setPickerHsv(h, cpState.s, cpState.v, null);
    };

    /* 饱和度 / 明度方块：按下立即取色，按住拖动（setPointerCapture 保证移出画布也能继续拖） */
    sv.addEventListener('pointerdown', function (e) {
      if (!cpState.open) return;
      e.preventDefault();
      cpState.drag = 'sv';
      try { sv.setPointerCapture(e.pointerId); } catch (err) {}
      svAt(e);
    });
    sv.addEventListener('pointermove', function (e) { if (cpState.drag === 'sv') svAt(e); });
    const endSv = function () { if (cpState.drag === 'sv') cpState.drag = null; };
    sv.addEventListener('pointerup', endSv);
    sv.addEventListener('pointercancel', endSv);

    /* 色相条：同样按下即取色并支持拖动 */
    hue.addEventListener('pointerdown', function (e) {
      if (!cpState.open) return;
      e.preventDefault();
      cpState.drag = 'hue';
      try { hue.setPointerCapture(e.pointerId); } catch (err) {}
      hueAt(e);
    });
    hue.addEventListener('pointermove', function (e) { if (cpState.drag === 'hue') hueAt(e); });
    const endHue = function () { if (cpState.drag === 'hue') cpState.drag = null; };
    hue.addEventListener('pointerup', endHue);
    hue.addEventListener('pointercancel', endHue);

    /* HEX 输入：边输边生效（3 位 / 6 位均可）；失焦 / 回车时回填合法值 */
    els.cpHex.addEventListener('input', function () {
      const v = els.cpHex.value.trim();
      if (/^#?[0-9a-fA-F]{6}$/.test(v) || /^#?[0-9a-fA-F]{3}$/.test(v)) setPickerHex(v, 'hex');
    });
    els.cpHex.addEventListener('blur', function () { els.cpHex.value = cpState.hex; });
    els.cpHex.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        setPickerHex(els.cpHex.value, 'hex');
        els.cpHex.value = cpState.hex;
        els.cpHex.blur();
      }
    });

    /* R / G / B 输入：三个都是数字就合成 HEX（越界自动夹到 0～255，不打断输入） */
    const onRgbInput = function () {
      const r = parseFloat(els.cpR.value), g = parseFloat(els.cpG.value), b = parseFloat(els.cpB.value);
      if (!isFinite(r) || !isFinite(g) || !isFinite(b)) return;
      setPickerHex(rgbToHex(r, g, b), 'rgb');
    };
    [els.cpR, els.cpG, els.cpB].forEach(function (inp) {
      inp.addEventListener('input', onRgbInput);
      inp.addEventListener('blur', function () {
        const rgb = hexToRgb(cpState.hex);
        els.cpR.value = rgb[0]; els.cpG.value = rgb[1]; els.cpB.value = rgb[2];
      });
    });

    els.cpOk.addEventListener('click', function () { closeColorPicker(cpState.hex); });
    els.cpCancel.addEventListener('click', function () { closeColorPicker(null); });
    els.cpClose.addEventListener('click', function () { closeColorPicker(null); });
    els.cpDelete.addEventListener('click', function () {
      const fn = cpDeleteFn;
      closeColorPicker(null);
      if (fn) fn();
    });
    modal.addEventListener('pointerdown', function (e) {
      if (e.target === modal) closeColorPicker(null);
    });
  }

  /* ---------------- 导入导出 ---------------- */

  function safeFileName(s) {
    return String(s || '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_').slice(0, 40) || 'level';
  }

  function doExport(kind) {
    const lv = level();
    if (!lv) return;
    if (kind === 'json') {
      const raw = {
        format: 'nailforge',
        version: 1,
        activeLevelId: lv.id,
        shapes: shapeLib(),
        levels: App.project.levels
      };
      NF.download('nailforge_levels_' + NF.today() + '.json', JSON.stringify(raw, null, 2));
      toast('项目 JSON 已导出');
    } else if (kind === 'js') {
      const txt = '/* 拆钉工坊导出 · ' + new Date().toLocaleString('zh-CN') + ' */\n' +
        'window.NAIL_LEVELS = ' + JSON.stringify(App.project.levels, null, 2) + ';\n';
      NF.download('levels.js', txt, 'text/javascript;charset=utf-8');
      toast('levels.js 已导出');
    } else if (kind === 'current') {
      NF.download(safeFileName(lv.name) + '.json', JSON.stringify(lv, null, 2));
      toast('当前关卡已导出');
    }
  }

  function triggerImport() {
    els.fileInput.value = '';
    els.fileInput.click();
  }

  async function handleImportFile(file) {
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const norm = NF.normalizeProject(raw);
      const ok = await askConfirm({
        title: '导入关卡数据',
        text: '将替换当前工程（共 ' + norm.project.levels.length + ' 个关卡）。建议先导出备份，导入后仍可用 Ctrl+Z 撤销。',
        okText: '导入并替换'
      });
      if (!ok) return;
      App.project = norm.project;
      App.levelIndex = NF.clamp(norm.levelIndex, 0, norm.project.levels.length - 1);
      App.selection.clear();
      App.hover = null;
      restorePlankShapePref();
      commitHistory();
      refreshUI();
      fitView();
      /* 导入的旧数据里可能本来就有同层重叠的木板：提示一下，后续编辑时也不会再新增重叠 */
      let overlapPairs = 0;
      norm.project.levels.forEach(function (l) {
        const planks = l.objects.filter(function (o) { return o.type === 'plank'; });
        for (let i = 0; i < planks.length; i++) {
          for (let j = i + 1; j < planks.length; j++) {
            if (NF.planksOverlap(planks[i], planks[j])) overlapPairs++;
          }
        }
      });
      if (overlapPairs) {
        toast('导入成功，共 ' + norm.project.levels.length + ' 个关卡；发现 ' + overlapPairs +
          ' 处同层木板重叠（旧数据），建议在编辑器里挪开整理', 'warn');
      } else {
        toast('导入成功，共 ' + norm.project.levels.length + ' 个关卡');
      }
    } catch (err) {
      console.error('[拆钉工坊] 导入失败', err);
      toast('导入失败：' + (err && err.message ? err.message : '文件格式不正确'), 'error');
    }
  }

  /* ---------------- 画布坐标与拾取 ---------------- */

  function screenPoint(e) {
    const rect = els.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function updateWorldMouse() {
    const w = R.screenToWorld(App.mouse.sx, App.mouse.sy, App.view);
    App.mouse.wx = w.x;
    App.mouse.wy = w.y;
    els.coordText.textContent = 'x ' + Math.round(w.x) + '   y ' + Math.round(w.y);
  }

  function snapPoint(p, on) {
    if (!on) return { x: p.x, y: p.y };
    const g = level().grid;
    return { x: NF.snapTo(p.x, g), y: NF.snapTo(p.y, g) };
  }

  function nailPlacementPoint() {
    if (!App.mouse.inside || !level()) return null;
    const lv = level();
    const raw = { x: App.mouse.wx, y: App.mouse.wy };
    if (!lv.snap) return raw;
    const snapped = {
      x: NF.snapTo(raw.x, lv.grid),
      y: NF.snapTo(raw.y, lv.grid)
    };
    const rawCover = NF.bodiesUnderNail(lv, raw);
    const snapCover = NF.bodiesUnderNail(lv, snapped);
    const rawN = rawCover.planks.length + rawCover.anchors.length;
    const snapN = snapCover.planks.length + snapCover.anchors.length;
    return snapN >= rawN ? snapped : raw;
  }

  function pickAt(sx, sy) {
    if (!level()) return null;
    const m = R.screenToWorld(sx, sy, App.view);
    const cur = curLayer();
    /* 只有当前编辑层可被选中，参照层（上方/下方）不可编辑 */
    const objs = level().objects.filter(function (o) { return (o.layer || 0) === cur; });

    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      if (o.type !== 'nail') continue;
      const sp = R.worldToScreen(o.x, o.y, App.view);
      const hitR = Math.max(11, (NF.nailRadius(o, level()) + 4) * App.view.scale);
      if (NF.pointDist(sx, sy, sp.x, sp.y) <= hitR) return { kind: 'nail', obj: o };
    }
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      if (o.type === 'plank' && NF.pointInPlank(m.x, m.y, o)) return { kind: 'plank', obj: o };
    }
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      if (o.type === 'anchor' && NF.pointInRect(m.x, m.y, o)) return { kind: 'anchor', obj: o };
    }

    const lv = level();
    if (lv.winMode === 'drop') {
      const lineP = R.worldToScreen(0, lv.clearY, App.view);
      const left = R.worldToScreen(0, 0, App.view).x;
      const right = R.worldToScreen(lv.width, 0, App.view).x;
      if (Math.abs(sy - lineP.y) <= 7 && sx >= left && sx <= right) {
        return { kind: 'line', obj: null };
      }
    }
    return null;
  }

  function selectedSingleRect() {
    if (App.selection.size !== 1) return null;
    const id = App.selection.values().next().value;
    const o = byId(id);
    if (!o) return null;
    return (o.type === 'plank' || o.type === 'anchor') ? o : null;
  }

  function selectionHandlePositions(o) {
    const corners = NF.rectCorners(o).map(function (p) {
      return R.worldToScreen(p.x, p.y, App.view);
    });
    const rotLocal = NF.localToWorld(0, -o.h / 2 - 30 / App.view.scale, o);
    const rot = R.worldToScreen(rotLocal.x, rotLocal.y, App.view);
    return { corners: corners, rot: rot };
  }

  /* ---------------- 同层木板防重叠 ----------------
   * 规则：同一层里任意两块木板都不能有面积重叠（边贴边不算）。
   * 所有会让木板新增 / 移动 / 变形 / 换层的操作，改动前都先用探针副本试算一遍，
   * 会重叠就拒绝或停在最后一个不重叠的位置。 */

  /* 检查一组木板（活对象或副本）是否会与同层其他木板重叠。
   * ignoreIds：本次一起被操作、不参与比较的 id（一起拖动的木板、被替换前的自己等）。
   * baseline：{ 木板id: [旧木板id...] }，只记录操作开始前就与它重叠的木板（旧存档 / 导入数据里
   *           可能本来就有重叠）：这些木板在本次操作里允许继续保持重叠，免得旧数据一碰就被锁死，
   *           但除此之外不允许再压到任何新木板。 */
  function groupConflict(probes, ignoreIds, baseline) {
    const lv = level();
    if (!lv) return null;
    const baseSkip = new Set(ignoreIds || []);
    for (let i = 0; i < probes.length; i++) if (probes[i] && probes[i].id) baseSkip.add(probes[i].id);
    for (let i = 0; i < probes.length; i++) {
      const p = probes[i];
      if (!p || p.type !== 'plank') continue;
      const base = baseline && p.id ? baseline[p.id] : null;
      const skip = new Set(baseSkip);
      if (base) base.forEach(function (id) { skip.add(id); });
      const hit = NF.findPlankOverlap(lv.objects, p, skip);
      if (hit) return hit;
      for (let j = i + 1; j < probes.length; j++) {
        const q = probes[j];
        if (!q || q.type !== 'plank') continue;
        if (base && q.id && base.indexOf(q.id) >= 0) continue;
        if (NF.planksOverlap(p, q)) return q;
      }
    }
    return null;
  }

  /* 单块木板探针：返回与它重叠的同层木板或 null */
  function plankConflict(probe, ignoreIds) {
    return groupConflict([probe], ignoreIds, null);
  }

  /* 操作开始前，记录 objs 里每块木板已经与哪些「不在 objs 里」的同层木板重叠 */
  function overlapBaseline(objs) {
    const lv = level();
    const out = {};
    if (!lv) return out;
    const skip = new Set(objs.map(function (o) { return o.id; }));
    const list = lv.objects;
    objs.forEach(function (p) {
      if (!p || p.type !== 'plank') return;
      const hits = [];
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (!o || o.type !== 'plank' || skip.has(o.id)) continue;
        if (NF.planksOverlap(p, o)) hits.push(o.id);
      }
      if (hits.length) out[p.id] = hits;
    });
    return out;
  }

  function overlapToast(msg) {
    toast(msg || '同一层的木板不能重叠，已停在最后一个不重叠的位置', 'warn');
  }

  /* 按当前形状 / 颜色组一块「探针木板」，用于绘制中的幽灵预览 */
  function plankProbeFromRect(r) {
    const def = currentShapeDef();
    const w = Math.max(10, r.w), h = Math.max(10, r.h);
    return {
      type: 'plank',
      x: NF.round(r.x + r.w / 2, 1),
      y: NF.round(r.y + r.h / 2, 1),
      w: NF.round(w, 1),
      h: NF.round(h, 1),
      angle: 0,
      layer: curLayer(),
      shape: def.kind,
      pts: def.kind === 'poly' && def.pts ? def.pts : null
    };
  }

  function updateHover() {
    if (App.playing) return;
    const m = App.mouse;
    if (!m.inside || App.pan) {
      if (App.hover !== null) { App.hover = null; updateCursor(); }
      return;
    }

    let hover = null;
    const single = App.tool === 'select' ? selectedSingleRect() : null;
    if (single) {
      const hp = selectionHandlePositions(single);
      if (NF.pointDist(m.sx, m.sy, hp.rot.x, hp.rot.y) <= 13) {
        hover = { kind: 'rotate', id: single.id };
      } else {
        for (let i = 0; i < 4; i++) {
          if (NF.pointDist(m.sx, m.sy, hp.corners[i].x, hp.corners[i].y) <= 10) {
            hover = { kind: 'handle', id: single.id, corner: i };
            break;
          }
        }
      }
    }
    if (!hover) {
      const hit = pickAt(m.sx, m.sy);
      if (hit) hover = { kind: hit.kind, id: hit.obj ? hit.obj.id : null };
    }

    const changed = (hover && (!App.hover || hover.kind !== App.hover.kind || hover.id !== App.hover.id || hover.corner !== App.hover.corner))
      || (!hover && App.hover);
    App.hover = hover;
    if (changed) updateCursor();
    else updateCursor();
  }

  /* ---------------- 编辑器渲染 ---------------- */

  function normalizedDragRect(drag) {
    const a = drag.start, b = drag.current || drag.start;
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(b.x - a.x),
      h: Math.abs(b.y - a.y)
    };
  }

  function highlightShapes(ctx, objs, s) {
    if (!objs.length) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(242,160,61,.85)';
    ctx.lineWidth = 1.6 / s;
    ctx.setLineDash([6 / s, 4 / s]);
    objs.forEach(function (o) {
      ctx.save();
      ctx.translate(o.x, o.y);
      ctx.rotate(o.angle || 0);
      if (o.type === 'plank') R.plankPath(ctx, o);
      else NF.roundRect(ctx, -o.w / 2, -o.h / 2, o.w, o.h, 4);
      ctx.stroke();
      ctx.restore();
    });
    ctx.restore();
  }

  /* 拖动绘制时幽灵的尺寸：拖出的范围足够大就用它，单击（几乎没拖动）则用当前形状的默认尺寸 */
  function dragPreviewRect(drag) {
    const r = normalizedDragRect(drag);
    if (r.w < 8 && r.h < 8) {
      const lv = level();
      const c = snapPoint(drag.start, lv && lv.snap);
      const sz = drag.tool === 'plank' ? shapeDefSize(currentShapeDef()) : { w: 220, h: 40 };
      return { x: c.x - sz.w / 2, y: c.y - sz.h / 2, w: sz.w, h: sz.h };
    }
    return { x: r.x, y: r.y, w: Math.max(r.w, 10), h: Math.max(r.h, 10) };
  }

  function drawGhostRect(ctx, r, s, tool, bad) {
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    const w = Math.max(r.w, 1), h = Math.max(r.h, 1);
    ctx.strokeStyle = bad ? 'rgba(198,74,54,.95)' : 'rgba(242,160,61,.9)';
    ctx.lineWidth = 1.5 / s;
    ctx.lineJoin = 'round';
    ctx.setLineDash([6 / s, 4 / s]);
    if (tool === 'plank') {
      const def = currentShapeDef();
      ctx.fillStyle = bad ? 'rgba(198,74,54,.24)' : 'rgba(69,174,234,.24)';
      R.plankPath(ctx, { w: w, h: h, shape: def.kind, pts: def.pts });
    } else {
      ctx.fillStyle = 'rgba(94,85,75,.22)';
      NF.roundRect(ctx, -w / 2, -h / 2, w, h, 4);
    }
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  function renderEditor() {
    const ctx = App.ctx;
    const vp = App.viewport;
    const view = App.view;
    const lv = level();
    if (!lv) return;

    ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
    ctx.clearRect(0, 0, vp.w, vp.h);

    R.applyWorld(ctx, view);
    R.drawBoard(ctx, lv, view.scale, {});
    R.drawClearZone(ctx, lv, view.scale, {});

    const sel = App.selection;
    const hover = App.hover;
    const objs = lv.objects;
    const count = layerCount();
    const cur = curLayer();
    const GHOST_ALPHA = 0.42;

    /* 从底层到顶层逐层绘制：当前编辑层不透明可编辑，上下参照层半透明只读 */
    for (let li = 0; li < count; li++) {
      if (!isLayerShown(li)) continue;
      const ghost = li !== cur;
      const alpha = ghost ? GHOST_ALPHA : undefined;

      const layerObjList = [];
      for (let i = 0; i < objs.length; i++) {
        if ((objs[i].layer || 0) === li) layerObjList.push(objs[i]);
      }
      if (!layerObjList.length) continue;

      for (let i = 0; i < layerObjList.length; i++) {
        const o = layerObjList[i];
        if (o.type !== 'anchor') continue;
        R.drawAnchor(ctx, o, view.scale, {
          selected: !ghost && sel.has(o.id),
          hover: !ghost && !!(hover && hover.kind === 'anchor' && hover.id === o.id),
          alpha: alpha
        });
      }
      for (let i = 0; i < layerObjList.length; i++) {
        const o = layerObjList[i];
        if (o.type !== 'plank') continue;
        R.drawPlank(ctx, o, view.scale, {
          selected: !ghost && sel.has(o.id),
          hover: !ghost && !!(hover && hover.kind === 'plank' && hover.id === o.id),
          alpha: alpha
        });
      }
      for (let i = 0; i < layerObjList.length; i++) {
        const o = layerObjList[i];
        if (o.type !== 'nail') continue;
        R.drawNail(ctx, { x: o.x, y: o.y, r: NF.nailRadius(o, lv) }, view.scale, {
          selected: !ghost && sel.has(o.id),
          hover: !ghost && !!(hover && hover.kind === 'nail' && hover.id === o.id),
          unused: !ghost && !NF.nailUseful(lv, o),
          alpha: alpha
        });
      }
    }

    /* 钉子工具预览 */
    if (App.tool === 'nail' && !App.drag && App.mouse.inside) {
      const p = nailPlacementPoint();
      if (p) {
        const cover = NF.bodiesUnderNail(lv, p);
        highlightShapes(ctx, cover.planks.concat(cover.anchors), view.scale);
        R.drawNail(ctx, { x: p.x, y: p.y, r: NF.nailRadius({ r: NF.DEFAULTS.nailR }, lv) }, view.scale, { alpha: 0.55 });
      }
    }

    /* 绘制中的幽灵：新木板会与同层木板重叠时变红提示 */
    if (App.drag && App.drag.type === 'draw') {
      const gr = dragPreviewRect(App.drag);
      const bad = App.drag.tool === 'plank' && !!plankConflict(plankProbeFromRect(gr), null);
      drawGhostRect(ctx, gr, view.scale, App.drag.tool, bad);
    }

    /* 回收线高亮 */
    if (lv.winMode === 'drop' && ((hover && hover.kind === 'line') || (App.drag && App.drag.type === 'line'))) {
      ctx.strokeStyle = 'rgba(242,160,61,.9)';
      ctx.lineWidth = 3 / view.scale;
      ctx.beginPath();
      ctx.moveTo(0, lv.clearY);
      ctx.lineTo(lv.width, lv.clearY);
      ctx.stroke();
    }

    /* 框选 */
    if (App.drag && App.drag.type === 'marquee') {
      const r = normalizedDragRect(App.drag);
      ctx.fillStyle = 'rgba(242,160,61,.1)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(242,160,61,.8)';
      ctx.lineWidth = 1.2 / view.scale;
      ctx.setLineDash([5 / view.scale, 4 / view.scale]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.setLineDash([]);
    }

    R.restore(ctx);

    /* 屏幕层 */
    R.clearLineChip(ctx, lv, view, { vh: vp.h });

    /* 多层时在画板左上角标注当前编辑层 */
    if (count > 1) {
      const corner = R.worldToScreen(0, 0, view);
      R.chip(ctx, corner.x + 10, Math.max(corner.y - 15, 14), '编辑第 ' + (cur + 1) + ' 层 · 共 ' + count + ' 层', {
        bg: 'rgba(30,23,16,.9)',
        fg: '#ffe6bd',
        border: 'rgba(242,160,61,.4)',
        shadow: true
      });
    }

    if (!App.playing && App.tool === 'select' && App.selection.size === 1) {
      const o = selectedSingleRect();
      if (o) R.drawSelectionHandles(ctx, o, view);
    }

    if (App.drag) {
      if (App.drag.type === 'draw') {
        const r = dragPreviewRect(App.drag);
        const sp = R.worldToScreen(r.x + r.w / 2, r.y, view);
        const bad = App.drag.tool === 'plank' && !!plankConflict(plankProbeFromRect(r), null);
        R.chip(ctx, sp.x, sp.y - 20, (bad ? '同层重叠 · ' : '') + Math.round(r.w) + ' × ' + Math.round(r.h), {
          align: 'center', bg: bad ? 'rgba(150,62,45,.94)' : 'rgba(30,23,16,.92)', border: 'rgba(255,255,255,.12)'
        });
      } else if (App.drag.type === 'resize') {
        const o = selectedSingleRect();
        if (o) {
          const sp = R.worldToScreen(o.x, o.y, view);
          R.chip(ctx, sp.x, sp.y, Math.round(o.w) + ' × ' + Math.round(o.h), {
            align: 'center', bg: 'rgba(30,23,16,.92)'
          });
        }
      } else if (App.drag.type === 'rotate') {
        const o = selectedSingleRect();
        if (o) {
          const hp = selectionHandlePositions(o);
          R.chip(ctx, hp.rot.x, hp.rot.y - 22, Math.round(o.angle / NF.DEG) + '°', {
            align: 'center', bg: 'rgba(30,23,16,.92)', border: 'rgba(242,160,61,.4)'
          });
        }
      }
    }

    /* 钉子工具提示 */
    if (App.tool === 'nail' && !App.drag && App.mouse.inside) {
      const p = nailPlacementPoint();
      if (p) {
        const cover = NF.bodiesUnderNail(lv, p);
        const n = cover.planks.length + cover.anchors.length;
        R.chip(ctx, App.mouse.sx + 16, App.mouse.sy + 24,
          n === 0 ? '未压到部件，仅作装饰' : '钉住 ' + n + ' 个部件', {
            bg: n === 0 ? 'rgba(150,62,45,.92)' : 'rgba(30,23,16,.92)',
            border: 'rgba(255,255,255,.12)'
          });
      }
    }

    /* 纸面水印 */
    const wm = R.worldToScreen(lv.width - 16, lv.height - 12, view);
    if (wm.x < vp.w && wm.y < vp.h) {
      ctx.save();
      ctx.font = '600 10px ui-monospace, Consolas, monospace';
      ctx.fillStyle = 'rgba(92,62,30,.3)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('NAILFORGE · ' + lv.width + ' × ' + lv.height, wm.x, wm.y);
      ctx.restore();
    }
  }

  /* ---------------- 指针交互 ---------------- */

  /* 选中木板/平台内已有的钉子（仅当前编辑层），用于跟随移动 */
  function nailsInside(objs) {
    const carriers = objs.filter(function (o) { return o.type === 'plank' || o.type === 'anchor'; });
    if (!carriers.length) return [];
    const cur = curLayer();
    const out = [];
    allObjects().forEach(function (o) {
      if (o.type !== 'nail') return;
      if ((o.layer || 0) !== cur) return;
      for (let i = 0; i < carriers.length; i++) {
        if (NF.pointInObj(o.x, o.y, carriers[i])) { out.push(o); return; }
      }
    });
    return out;
  }

  function onPointerDown(e) {
    if (e.button === 2) return;
    const p = screenPoint(e);
    App.mouse.sx = p.x;
    App.mouse.sy = p.y;
    App.mouse.inside = true;
    updateWorldMouse();

    if (e.button === 1 || App.spaceDown) {
      e.preventDefault();
      App.pan = { sx: p.x, sy: p.y, panX: App.view.panX, panY: App.view.panY };
      try { els.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      App.pointerId = e.pointerId;
      updateCursor();
      return;
    }

    if (App.playing) {
      /* 试玩：按住圆形底板滑动 = 旋转底板上的平台 / 木板 / 钉子；按一下就松开 = 轻点拔钉。
       * 底板范围内的按下立刻进入「按住」状态，不需要长按等待：一滑动就 1:1 旋转；
       * 没真正转动过就松手则算轻点，用松手位置拔钉（所以按在钉子上旋转时不会误拔那枚钉子）。
       * 圆形底板以外的角落仍按下即拔。 */
      if (e.button === 0) {
        if (plateHold) return;   /* 已经有一根手指在按住底板 */
        if (inBasePlate(p.x, p.y) && NF.Play.canTurn && NF.Play.canTurn()) {
          beginPlateHold(e, p);
        } else {
          NF.Play.tap(p.x, p.y, App.view);
          setPlateCursor(p.x, p.y);
        }
      }
      return;
    }

    if (e.button !== 0 || !level()) return;
    try { els.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    App.pointerId = e.pointerId;

    const world = R.screenToWorld(p.x, p.y, App.view);
    const lv = level();

    if (App.tool === 'nail') {
      const np = nailPlacementPoint();
      if (!np) return;
      const dup = allObjects().some(function (o) {
        return o.type === 'nail' && NF.pointDist(o.x, o.y, np.x, np.y) < 12;
      });
      if (dup) { toast('这里已经有钉子了', 'warn'); return; }
      const nail = NF.createNail(NF.round(np.x, 1), NF.round(np.y, 1), curLayer());
      allObjects().push(nail);
      App.selection = new Set([nail.id]);
      commitHistory();
      rebuildSelectionPanel();
      updateCounts();
      updateHover();
      return;
    }

    if (App.tool === 'eraser') {
      const hit = pickAt(p.x, p.y);
      if (hit && hit.obj) removeObjects([hit.obj.id]);
      return;
    }

    if (App.tool === 'plank' || App.tool === 'anchor') {
      const start = snapPoint(world, lv.snap);
      App.drag = {
        type: 'draw',
        tool: App.tool,
        start: start,
        current: start
      };
      updateHover();
      return;
    }

    /* 选择工具 */
    const single = selectedSingleRect();
    if (single) {
      const hp = selectionHandlePositions(single);
      if (NF.pointDist(p.x, p.y, hp.rot.x, hp.rot.y) <= 13) {
        App.drag = {
          type: 'rotate',
          objId: single.id,
          orig: NF.clone(single),
          center: { x: single.x, y: single.y },
          startAngle: Math.atan2(world.y - single.y, world.x - single.x),
          angle0: single.angle,
          carry: nailsInside([single]).map(function (n) { return NF.clone(n); }),
          ids: new Set([single.id]),
          baseline: overlapBaseline([single]),
          blocked: false,
          moved: false
        };
        return;
      }
      for (let i = 0; i < 4; i++) {
        if (NF.pointDist(p.x, p.y, hp.corners[i].x, hp.corners[i].y) <= 10) {
          App.drag = {
            type: 'resize',
            objId: single.id,
            orig: NF.clone(single),
            corner: i,
            carry: nailsInside([single]).map(function (n) { return NF.clone(n); }),
            ids: new Set([single.id]),
            baseline: overlapBaseline([single]),
            blocked: false,
            moved: false
          };
          return;
        }
      }
    }

    const hit = pickAt(p.x, p.y);

    if (hit && hit.kind === 'line') {
      App.drag = { type: 'line', moved: false };
      return;
    }

    if (hit && hit.obj) {
      const id = hit.obj.id;
      if (e.shiftKey) {
        if (App.selection.has(id)) App.selection.delete(id);
        else App.selection.add(id);
      } else if (!App.selection.has(id)) {
        App.selection = new Set([id]);
        App.hover = null;
      }

      rebuildSelectionPanel();

      if (App.selection.has(id)) {
        const origs = selected().map(function (o) { return NF.clone(o); });
        const seen = new Set(origs.map(function (o) { return o.id; }));
        nailsInside(selected()).forEach(function (n) {
          if (seen.has(n.id)) return;
          seen.add(n.id);
          origs.push(NF.clone(n));
        });
        App.drag = {
          type: 'move',
          moved: false,
          start: world,
          origs: origs,
          primary: id,
          ids: new Set(origs.map(function (o) { return o.id; })),
          baseline: overlapBaseline(origs),
          blocked: false,
          lastDx: 0,
          lastDy: 0
        };
      }
      updateHover();
      return;
    }

    /* 空白处 */
    if (!e.shiftKey) {
      App.selection.clear();
      rebuildSelectionPanel();
    }
    App.drag = {
      type: 'marquee',
      moved: false,
      start: world,
      current: world,
      base: new Set(App.selection)
    };
    updateHover();
  }

  function onPointerMove(e) {
    const p = screenPoint(e);
    App.mouse.inside = true;
    App.mouse.sx = p.x;
    App.mouse.sy = p.y;
    updateWorldMouse();

    if (App.playing) {
      if (plateHold) {
        if (e.pointerId === undefined || e.pointerId === plateHold.id) {
          movePlateRotate(p.x, p.y);
          els.canvas.style.cursor = 'grabbing';
        }
        return;
      }
      setPlateCursor(p.x, p.y);
      return;
    }

    if (App.pan) {
      App.view.panX = App.pan.panX + (p.x - App.pan.sx);
      App.view.panY = App.pan.panY + (p.y - App.pan.sy);
      App.viewManual = true;
      return;
    }

    const drag = App.drag;
    if (!drag) { updateHover(); return; }

    const world = R.screenToWorld(p.x, p.y, App.view);
    const lv = level();

    if (drag.type === 'move') {
      let dx = world.x - drag.start.x;
      let dy = world.y - drag.start.y;
      if (lv.snap) {
        let primaryOrig = null;
        for (let i = 0; i < drag.origs.length; i++) {
          if (drag.origs[i].id === drag.primary) { primaryOrig = drag.origs[i]; break; }
        }
        if (primaryOrig) {
          dx = NF.snapTo(primaryOrig.x + dx, lv.grid) - primaryOrig.x;
          dy = NF.snapTo(primaryOrig.y + dy, lv.grid) - primaryOrig.y;
        }
      }
      const moveProbes = function (tdx, tdy) {
        const probes = [];
        for (let i = 0; i < drag.origs.length; i++) {
          const orig = drag.origs[i];
          probes.push(Object.assign({}, orig, { x: NF.round(orig.x + tdx, 1), y: NF.round(orig.y + tdy, 1) }));
        }
        return probes;
      };
      /* 先试目标位置；被挡住就分别试「只动 X」「只动 Y」，让木板能贴着别的木板滑过去 */
      const tries = [[dx, dy], [dx, drag.lastDy], [drag.lastDx, dy]];
      let done = false;
      for (let k = 0; k < tries.length && !done; k++) {
        const tx = tries[k][0], ty = tries[k][1];
        if (k > 0 && tx === drag.lastDx && ty === drag.lastDy) continue;
        const probes = moveProbes(tx, ty);
        if (groupConflict(probes, drag.ids, drag.baseline)) continue;
        for (let i = 0; i < probes.length; i++) {
          const live = byId(probes[i].id);
          if (!live) continue;
          live.x = probes[i].x;
          live.y = probes[i].y;
        }
        drag.lastDx = tx; drag.lastDy = ty;
        drag.moved = true;
        drag.blocked = false;
        syncPanelFromSelection();
        done = true;
      }
      if (!done) {
        /* 完全挪不动：保持在上一次合法位置，松手时提示 */
        if (dx !== drag.lastDx || dy !== drag.lastDy) drag.blocked = true;
        if (drag.moved) syncPanelFromSelection();
      }
      return;
    }

    if (drag.type === 'resize') {
      const orig = drag.orig;
      const o = byId(drag.objId);
      if (!o) return;
      const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]][drag.corner];
      const ax = { x: Math.cos(orig.angle), y: Math.sin(orig.angle) };
      const ay = { x: -Math.sin(orig.angle), y: Math.cos(orig.angle) };
      const O = NF.localToWorld(-signs[0] * orig.w / 2, -signs[1] * orig.h / 2, orig);
      const rx = world.x - O.x, ry = world.y - O.y;
      const u = rx * ax.x + ry * ax.y;
      const v = rx * ay.x + ry * ay.y;
      const w = NF.clamp(signs[0] * u, 10, 6000);
      const h = NF.clamp(signs[1] * v, 10, 6000);
      const nw = Math.round(w * 10) / 10, nh = Math.round(h * 10) / 10;
      const nx = Math.round((O.x + ax.x * signs[0] * w / 2 + ay.x * signs[1] * h / 2) * 10) / 10;
      const ny = Math.round((O.y + ax.y * signs[0] * w / 2 + ay.y * signs[1] * h / 2) * 10) / 10;
      if (o.type === 'plank') {
        const probe = Object.assign({}, orig, { w: nw, h: nh, x: nx, y: ny, angle: orig.angle });
        if (groupConflict([probe], drag.ids, drag.baseline)) {
          if (nw !== o.w || nh !== o.h || nx !== o.x || ny !== o.y) drag.blocked = true;
          return;
        }
      }
      drag.blocked = false;
      o.w = nw;
      o.h = nh;
      o.x = nx;
      o.y = ny;
      o.angle = orig.angle;
      if (drag.carry && drag.carry.length) {
        const sx = o.w / orig.w, sy = o.h / orig.h;
        drag.carry.forEach(function (c) {
          const lc = NF.worldToLocal(c.x, c.y, orig);
          const wp = NF.localToWorld(lc.x * sx, lc.y * sy, o);
          const live = byId(c.id);
          if (live) {
            live.x = NF.round(wp.x, 1);
            live.y = NF.round(wp.y, 1);
          }
        });
      }
      drag.moved = true;
      syncPanelFromSelection();
      return;
    }

    if (drag.type === 'rotate') {
      const o = byId(drag.objId);
      if (!o) return;
      const cur = Math.atan2(world.y - drag.center.y, world.x - drag.center.x);
      let angle = drag.angle0 + (cur - drag.startAngle);
      if (e.shiftKey) {
        const step = 15 * NF.DEG;
        angle = Math.round(angle / step) * step;
      }
      angle = NF.normAngle(angle);
      if (o.type === 'plank') {
        const probe = Object.assign({}, drag.orig, { angle: angle });
        if (groupConflict([probe], drag.ids, drag.baseline)) {
          if (angle !== o.angle) drag.blocked = true;
          return;
        }
      }
      drag.blocked = false;
      o.angle = angle;
      if (drag.carry && drag.carry.length) {
        const delta = NF.normAngle(angle - drag.angle0);
        drag.carry.forEach(function (c) {
          const rp = NF.rotate(c.x - drag.center.x, c.y - drag.center.y, delta);
          const live = byId(c.id);
          if (live) {
            live.x = NF.round(drag.center.x + rp.x, 1);
            live.y = NF.round(drag.center.y + rp.y, 1);
          }
        });
      }
      drag.moved = true;
      syncPanelFromSelection();
      return;
    }

    if (drag.type === 'draw') {
      drag.current = snapPoint(world, lv.snap);
      return;
    }

    if (drag.type === 'line') {
      const y = lv.snap ? NF.snapTo(world.y, lv.grid) : world.y;
      lv.clearY = Math.round(NF.clamp(y, 0, lv.height));
      drag.moved = true;
      els.inpClearY.value = lv.clearY;
      return;
    }

    if (drag.type === 'marquee') {
      drag.current = world;
      drag.moved = true;
      return;
    }
  }

  function onPointerUp(e) {
    const p = screenPoint(e);
    App.mouse.sx = p.x;
    App.mouse.sy = p.y;
    updateWorldMouse();

    if (App.playing) {
      if (plateHold && (e.pointerId === undefined || e.pointerId === plateHold.id)) {
        /* 按住底板期间没有真正转动过就松手 = 轻点：用松手位置拔钉 */
        const isTap = !plateHold.moved && e.type !== 'pointercancel';
        endPlateHold(e);
        if (isTap) NF.Play.tap(p.x, p.y, App.view);
        if (e.pointerType === 'mouse') setPlateCursor(p.x, p.y);
        else els.canvas.style.cursor = 'default';
      }
      return;
    }

    if (App.pan) {
      App.pan = null;
      if (App.pointerId != null) {
        try { els.canvas.releasePointerCapture(App.pointerId); } catch (err) { /* ignore */ }
        App.pointerId = null;
      }
      updateCursor();
      return;
    }

    const drag = App.drag;
    if (!drag) { updateHover(); return; }
    App.drag = null;

    if (drag.type === 'move' || drag.type === 'resize' || drag.type === 'rotate' || drag.type === 'line') {
      if (drag.moved) commitHistory();
      if (drag.blocked && drag.moved && drag.type !== 'line') overlapToast();
    } else if (drag.type === 'draw') {
      finishDraw(drag);
    } else if (drag.type === 'marquee') {
      finishMarquee(drag, e.shiftKey);
    }

    if (App.pointerId != null) {
      try { els.canvas.releasePointerCapture(App.pointerId); } catch (err) { /* ignore */ }
      App.pointerId = null;
    }
    updateHover();
  }

  function finishDraw(drag) {
    const lv = level();
    const r = dragPreviewRect(drag);
    const w = Math.max(10, r.w), h = Math.max(10, r.h);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;

    let obj;
    if (drag.tool === 'plank') {
      const def = currentShapeDef();
      obj = NF.createPlank(NF.round(cx, 1), NF.round(cy, 1), NF.round(w, 1), NF.round(h, 1),
        App.lastPlankColor, 0, curLayer(), def.kind, def.pts ? NF.clone(def.pts) : null);
      /* 同一层的木板不允许重叠：新板压到同层已有木板就不放下去 */
      if (plankConflict(obj, null)) {
        toast('同一层的木板不能重叠，换个位置或新开一层吧', 'warn');
        return;
      }
    } else {
      obj = NF.createAnchor(NF.round(cx, 1), NF.round(cy, 1), NF.round(w, 1), NF.round(h, 1),
        App.lastAnchorColor, 0, curLayer());
    }

    lv.objects.push(obj);
    App.selection = new Set([obj.id]);
    commitHistory();
    rebuildSelectionPanel();
    updateCounts();
  }

  function finishMarquee(drag, shiftKey) {
    const r = normalizedDragRect(drag);
    const sel = new Set(shiftKey ? drag.base : []);
    const cur = curLayer();
    if (r.w > 3 || r.h > 3) {
      const objs = allObjects();
      for (let i = 0; i < objs.length; i++) {
        const o = objs[i];
        if ((o.layer || 0) !== cur) continue;   /* 只框选当前编辑层 */
        if (o.x >= r.x && o.x <= r.x + r.w && o.y >= r.y && o.y <= r.y + r.h) sel.add(o.id);
      }
    }
    App.selection = sel;
    rebuildSelectionPanel();
  }

  /* ---------------- 简单编辑操作 ---------------- */

  function removeObjects(ids) {
    const set = new Set(ids);
    const lv = level();
    if (!lv) return;
    const before = lv.objects.length;
    lv.objects = lv.objects.filter(function (o) { return !set.has(o.id); });
    if (lv.objects.length === before) return;
    App.selection.forEach(function (id) { if (set.has(id)) App.selection.delete(id); });
    commitHistory();
    rebuildSelectionPanel();
    updateCounts();
    updateHover();
  }

  function removeSelected() {
    if (!App.selection.size) return false;
    removeObjects(Array.from(App.selection));
    return true;
  }

  function duplicateSelected() {
    const objs = selected();
    if (!objs.length) return;
    const mkClones = function (dx, dy) {
      return objs.map(function (o) {
        const c = NF.clone(o);
        c.id = NF.uid(o.type === 'plank' ? 'k' : o.type === 'anchor' ? 'a' : 'n');
        c.x = NF.round(o.x + dx, 1);
        c.y = NF.round(o.y + dy, 1);
        return c;
      });
    };
    /* 以 24px 为步长往右下找第一块不和同层木板重叠的位置；不行再试纯水平 / 纯竖直 / 斜向 */
    const dirs = [[1, 1], [1, 0], [0, 1], [1, -1], [-1, 1]];
    let clones = null;
    for (let step = 1; step <= 24 && !clones; step++) {
      for (let k = 0; k < dirs.length && !clones; k++) {
        const cand = mkClones(24 * step * dirs[k][0], 24 * step * dirs[k][1]);
        if (!groupConflict(cand, [], null)) clones = cand;
      }
    }
    if (!clones) {
      toast('周围没有空位放复制出来的木板，先挪出一点空间再复制', 'warn');
      return;
    }
    level().objects.push.apply(level().objects, clones);
    App.selection = new Set(clones.map(function (c) { return c.id; }));
    commitHistory();
    rebuildSelectionPanel();
    updateCounts();
  }

  function nudgeSelected(dx, dy) {
    const objs = selected();
    if (!objs.length) return;
    const extra = nailsInside(objs).filter(function (n) { return !App.selection.has(n.id); });
    const moving = objs.concat(extra);
    const probes = moving.map(function (o) {
      return Object.assign({}, o, { x: NF.round(o.x + dx, 1), y: NF.round(o.y + dy, 1) });
    });
    if (groupConflict(probes, null, overlapBaseline(moving))) {
      overlapToast('同一层的木板不能重叠');
      return;
    }
    moving.forEach(function (o, i) {
      o.x = probes[i].x;
      o.y = probes[i].y;
    });
    syncPanelFromSelection();
    commitHistory();
  }

  function moveLayer(dir) {
    const objs = selected();
    if (objs.length !== 1) return;
    const arr = level().objects;
    const i = arr.indexOf(objs[0]);
    if (i < 0) return;
    const j = NF.clamp(i + dir, 0, arr.length - 1);
    if (i === j) return;
    arr.splice(i, 1);
    arr.splice(j, 0, objs[0]);
    commitHistory();
  }

  /* ---------------- 键盘 ---------------- */

  function onKeyDown(e) {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;

    /* 拾色器打开时：Esc 取消，回车确定（输入框里也可用），其它快捷键一律屏蔽 */
    if (cpState.open) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (typing) e.target.blur();
        closeColorPicker(null);
        return;
      }
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.target === els.cpHex) {
          setPickerHex(els.cpHex.value, 'hex');
          els.cpHex.value = cpState.hex;
        }
        closeColorPicker(cpState.hex);
        return;
      }
      if (!typing) e.preventDefault();
      return;
    }

    if (typing) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (!App.spaceDown) {
        App.spaceDown = true;
        updateCursor();
      }
      return;
    }

    if (!els.confirmModal.classList.contains('hidden')) {
      if (e.key === 'Escape') resolveConfirm(false);
      return;
    }
    if (!els.helpModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeHelp();
      return;
    }
    if (els.boardModal && !els.boardModal.classList.contains('hidden')) {
      if (e.key === 'Escape') { closeBoard(); return; }
      if (e.key === 'Enter') {
        if (board.mode === 'poly' && !board.closed && board.pts.length >= 3) closeBoardPolygon();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        boardUndo();
        return;
      }
      return;
    }

    if (e.key === '?') {
      openHelp();
      return;
    }

    if (App.playing) {
      if (e.key === 'Escape') { exitPlay(); return; }
      if (e.key === 'r' || e.key === 'R') { resetPlay(); return; }
      return;
    }

    const k = e.key.toLowerCase();

    if ((e.ctrlKey || e.metaKey) && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'd') {
      e.preventDefault();
      duplicateSelected();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 's') {
      e.preventDefault();
      if (saveNow()) toast('已保存到浏览器本地');
      return;
    }

    if (e.key === 'Escape') {
      if (App.drag) {
        App.drag = null;
        updateHover();
      } else if (App.selection.size) {
        App.selection.clear();
        rebuildSelectionPanel();
      }
      els.exportMenu.classList.add('hidden');
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSelected();
      return;
    }

    if (e.key.indexOf('Arrow') === 0) {
      if (!App.selection.size) return;
      e.preventDefault();
      const step = e.shiftKey ? level().grid : 1;
      if (e.key === 'ArrowLeft') nudgeSelected(-step, 0);
      else if (e.key === 'ArrowRight') nudgeSelected(step, 0);
      else if (e.key === 'ArrowUp') nudgeSelected(0, -step);
      else if (e.key === 'ArrowDown') nudgeSelected(0, step);
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const tools = { v: 'select', r: 'plank', n: 'nail', s: 'anchor', e: 'eraser' };
    if (tools[k]) { setTool(tools[k]); return; }

    if (k === 'g') {
      const lv = level();
      lv.snap = !lv.snap;
      els.inpSnap.checked = lv.snap;
      commitHistory();
      toast(lv.snap ? '网格吸附已开启' : '网格吸附已关闭', 'warn');
    }
  }

  function onKeyUp(e) {
    if (e.code === 'Space') {
      App.spaceDown = false;
      updateCursor();
    }
  }

  /* ---------------- 属性面板 ---------------- */

  function makeBtn(cls, iconId, label, onClick, title) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.innerHTML = iconId
      ? '<svg class="icon"><use href="#' + iconId + '"></use></svg>' + label
      : label;
    if (title) b.title = title;
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function numField(label, key, value, opts) {
    opts = opts || {};
    const wrap = document.createElement('label');
    wrap.className = 'prop-field' + (opts.full ? ' full' : '');
    const s = document.createElement('span');
    s.className = 'field-label';
    s.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.className = 'text-input';
    inp.dataset.key = key;
    inp.step = opts.step !== undefined ? opts.step : 1;
    if (opts.min !== undefined) inp.min = opts.min;
    if (opts.max !== undefined) inp.max = opts.max;
    inp.value = value;
    inp.addEventListener('input', function () {
      const v = parseFloat(inp.value);
      if (!isFinite(v)) return;
      applyProp(key, v, false);
    });
    inp.addEventListener('change', function () {
      const v = parseFloat(inp.value);
      if (!isFinite(v)) {
        syncPanelFromSelection();
        return;
      }
      applyProp(key, v, true);
    });
    wrap.appendChild(s);
    wrap.appendChild(inp);
    return wrap;
  }

  function applyProp(key, v, commit) {
    const objs = selected();
    if (objs.length !== 1) return;
    const o = objs[0];
    const prev = { x: o.x, y: o.y, w: o.w, h: o.h, angle: o.angle };
    if (key === 'x') o.x = NF.round(v, 1);
    else if (key === 'y') o.y = NF.round(v, 1);
    else if (key === 'w') o.w = NF.clamp(NF.round(v, 1), 10, 6000);
    else if (key === 'h') o.h = NF.clamp(NF.round(v, 1), 10, 6000);
    else if (key === 'angleDeg') o.angle = NF.normAngle(v * NF.DEG);
    else if (key === 'r') { prev.r = o.r; o.r = NF.clamp(NF.round(v, 1), 4, 20); }

    /* 改位置 / 尺寸 / 角度后如果会和同层木板重叠，就还原成修改前的数值 */
    if (o.type === 'plank' && plankConflict(o, [o.id])) {
      o.x = prev.x; o.y = prev.y; o.w = prev.w; o.h = prev.h; o.angle = prev.angle;
      if (commit) {
        toast('同一层的木板不能重叠，数值已还原', 'warn');
        syncPanelFromSelection(true);
      }
      return;
    }

    if (commit) {
      commitHistory();
      syncPanelFromSelection();
    }
  }

  function syncPanelFromSelection(force) {
    const objs = selected();
    if (objs.length !== 1) return;
    const o = objs[0];
    const fields = els.propFields.querySelectorAll('[data-key]');
    fields.forEach(function (inp) {
      if (!force && document.activeElement === inp) return;
      const k = inp.dataset.key;
      let v;
      if (k === 'x' || k === 'y' || k === 'w' || k === 'h') v = NF.round(o[k], 1);
      else if (k === 'angleDeg') v = Math.round(o.angle / NF.DEG);
      else if (k === 'r') v = o.r;
      if (v === undefined) return;
      inp.value = v;
      if (inp.type === 'range') {
        setRangeFill(inp);
        const val = inp.parentElement.querySelector('.val');
        if (val) {
          if (k === 'r') {
            const eff = NF.nailRadius(o, level());
            val.textContent = Math.abs(eff - o.r) > 0.01 ? (o.r + ' → 实际 ' + eff) : String(o.r);
          } else {
            val.textContent = v;
          }
        }
      }
    });
  }

  function buildRectFields(o) {
    const grid = document.createElement('div');
    grid.className = 'prop-grid';
    grid.appendChild(numField('宽 W', 'w', NF.round(o.w, 1), { min: 10, step: 1 }));
    grid.appendChild(numField('高 H', 'h', NF.round(o.h, 1), { min: 10, step: 1 }));
    grid.appendChild(numField('位置 X', 'x', NF.round(o.x, 1), { step: 1 }));
    grid.appendChild(numField('位置 Y', 'y', NF.round(o.y, 1), { step: 1 }));
    grid.appendChild(numField('角度 °', 'angleDeg', NF.round(o.angle / NF.DEG, 1), { step: 1 }));
    return grid;
  }

  /* 属性面板的颜色区（v1.6）：常用色板 + 末尾的自定义颜色按钮（PS 风格拾色器，可选任意 HEX 颜色）。
   * 自定义颜色不在色板里时，按钮直接显示该颜色并打「✓」高亮。 */
  function buildColorBlock(o, palette) {
    const isPlank = o.type === 'plank';
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'prop-label-row';
    row.innerHTML = '<span class="field-label">颜色</span>';
    wrap.appendChild(row);

    const sw = document.createElement('div');
    sw.className = 'swatches';

    const custom = document.createElement('button');
    custom.type = 'button';
    custom.className = 'swatch swatch-custom';
    custom.setAttribute('aria-label', '自定义颜色');

    const mks = [];
    const markActive = function () {
      const c = String(o.color || '').toLowerCase();
      let presetHit = false;
      mks.forEach(function (it) {
        const on = it.color.toLowerCase() === c;
        it.btn.classList.toggle('active', on);
        if (on) presetHit = true;
      });
      const customOn = !presetHit;
      custom.classList.toggle('active', customOn);
      custom.textContent = customOn ? '✓' : '+';
      custom.style.background = customOn
        ? 'linear-gradient(180deg, ' + NF.shade(o.color, 0.16) + ', ' + o.color + ')'
        : '';
      custom.title = customOn
        ? '自定义颜色 ' + o.color + '（点击用拾色器修改）'
        : '自定义颜色（打开拾色器）';
    };

    palette.forEach(function (color) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.style.background = 'linear-gradient(180deg, ' + NF.shade(color, 0.16) + ', ' + color + ')';
      b.title = color;
      b.addEventListener('click', function () {
        o.color = color;
        if (isPlank) App.lastPlankColor = color;
        else App.lastAnchorColor = color;
        markActive();
        commitHistory();
      });
      mks.push({ btn: b, color: color });
      sw.appendChild(b);
    });

    custom.addEventListener('click', function () {
      openColorPicker({
        color: o.color,
        title: isPlank ? '自定义木板颜色' : '自定义平台颜色',
        subtitle: '只修改当前选中的这个' + (isPlank ? '木板' : '平台') + '，拖动方块和色相条即可选色',
        presets: palette,
        onPick: function (hex) {
          o.color = hex;
          if (isPlank) App.lastPlankColor = hex;
          else App.lastAnchorColor = hex;
          markActive();
          commitHistory();
        }
      });
    });
    sw.appendChild(custom);
    markActive();
    wrap.appendChild(sw);
    return wrap;
  }

  function buildNailRadius(o) {
    const wrap = document.createElement('div');
    wrap.className = 'prop-field full';
    const row = document.createElement('div');
    row.className = 'prop-label-row';
    row.innerHTML = '<span class="field-label">钉帽半径</span>';
    const val = document.createElement('span');
    val.className = 'val';
    const fmtNailR = function () {
      const eff = NF.nailRadius(o, level());
      return Math.abs(eff - o.r) > 0.01 ? (o.r + ' → 实际 ' + eff) : String(o.r);
    };
    val.textContent = fmtNailR();
    row.appendChild(val);

    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = 5;
    inp.max = 18;
    inp.step = 1;
    inp.value = o.r;
    inp.dataset.key = 'r';
    setRangeFill(inp);

    inp.addEventListener('input', function () {
      const v = parseFloat(inp.value);
      if (!isFinite(v)) return;
      o.r = v;
      val.textContent = fmtNailR();
      setRangeFill(inp);
    });
    inp.addEventListener('change', function () {
      commitHistory();
    });

    wrap.appendChild(row);
    wrap.appendChild(inp);
    return wrap;
  }

  function buildNailInfo(o) {
    const lv = level();
    const cover = NF.bodiesUnderNail(lv, o);
    const info = document.createElement('div');
    info.className = 'nail-info' + (cover.planks.length ? '' : ' warn');
    const dot = document.createElement('span');
    dot.className = 'dot';
    const txt = document.createElement('div');
    if (!cover.planks.length) {
      txt.innerHTML = '<b>未连接木板</b><br>这一层里没有木板被这枚钉子压到，试玩时可随手拔掉。' +
        (cover.anchors.length ? '（压住了平台，但同层没有木板可钉）' : '');
    } else if (cover.planks.length === 1) {
      txt.innerHTML = '钉住 <b>1</b> 块木板' +
        (cover.anchors.length ? '与 <b>' + cover.anchors.length + '</b> 个平台' : '') +
        '，把它固定在画布上。';
    } else {
      txt.innerHTML = '连接 <b>' + cover.planks.length + '</b> 块木板' +
        (cover.anchors.length ? '，并固定在平台上。' : '。');
    }
    /* 钉子只作用于所在图层：同层里被它压到的木板/平台才参与连接 */
    const extra = document.createElement('div');
    extra.className = 'nail-layer-note';
    extra.textContent = '只作用于第 ' + ((o.layer || 0) + 1) + ' 层';
    txt.appendChild(extra);
    const sc = NF.nailScaleOf(lv);
    if (Math.abs(sc - 1) > 1e-6) {
      const scNote = document.createElement('div');
      scNote.className = 'nail-layer-note';
      scNote.textContent = '关卡钉子大小 ' + sc.toFixed(1) + '×：钉帽实际半径 ' + NF.nailRadius(o, lv) + '（' + o.r + ' × ' + sc.toFixed(1) + '）';
      txt.appendChild(scNote);
    }
    info.appendChild(dot);
    info.appendChild(txt);
    return info;
  }

  /* 多层关卡：把选中对象移动到指定层 */
  function buildMoveLayerRow(objs) {
    const count = layerCount();
    if (count <= 1) return null;
    const wrap = document.createElement('label');
    wrap.className = 'prop-field full move-layer-field';
    const s = document.createElement('span');
    s.className = 'field-label';
    s.textContent = '所在层';
    const sel = document.createElement('select');
    sel.className = 'text-input';
    sel.dataset.key = 'moveLayer';
    const layerSet = new Set(objs.map(function (o) { return o.layer || 0; }));
    if (layerSet.size > 1) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '分布在多个图层（选择以移动）';
      sel.appendChild(o);
    }
    for (let i = count - 1; i >= 0; i--) {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = '第 ' + (i + 1) + ' 层' + (i === count - 1 ? '（顶层）' : i === 0 ? '（底层）' : '');
      sel.appendChild(o);
    }
    sel.value = layerSet.size === 1 ? String(objs[0].layer || 0) : '';
    sel.addEventListener('change', function () {
      if (sel.value === '') return;
      moveSelectionToLayer(parseInt(sel.value, 10));
      /* 被重叠保护拦下时对象没有换层，把下拉框拨回实际所在层 */
      const cur = selected();
      if (cur.length) sel.value = layerSet.size === 1 ? String(cur[0].layer || 0) : '';
    });
    wrap.appendChild(s);
    wrap.appendChild(sel);
    return wrap;
  }

  function buildActions() {
    const wrap = document.createElement('div');
    wrap.className = 'prop-actions';
    wrap.appendChild(makeBtn('ghost-btn', 'i-copy', '复制', duplicateSelected));
    wrap.appendChild(makeBtn('ghost-btn danger-ghost', 'i-trash', '删除', removeSelected));
    return wrap;
  }

  function buildLayerRow() {
    const wrap = document.createElement('div');
    wrap.className = 'layer-row';
    wrap.appendChild(makeBtn('mini-btn', null, '下移一层', function () { moveLayer(-1); }));
    wrap.appendChild(makeBtn('mini-btn', null, '上移一层', function () { moveLayer(1); }));
    return wrap;
  }

  function buildMultiInfo(objs) {
    let p = 0, a = 0, n = 0;
    objs.forEach(function (o) {
      if (o.type === 'plank') p++;
      else if (o.type === 'anchor') a++;
      else n++;
    });
    const info = document.createElement('div');
    info.className = 'nail-info';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const txt = document.createElement('div');
    txt.innerHTML = '已选 <b>' + objs.length + '</b> 个对象<br>木板 ' + p + ' · 平台 ' + a + ' · 钉子 ' + n;
    info.appendChild(dot);
    info.appendChild(txt);
    return info;
  }

  function rebuildSelectionPanel() {
    updateShapeSection();
    const objs = selected();
    if (!objs.length) {
      els.selectionSection.classList.add('hidden');
      els.propFields.innerHTML = '';
      return;
    }
    els.selectionSection.classList.remove('hidden');
    els.propFields.innerHTML = '';

    if (objs.length > 1) {
      els.selTypeBadge.textContent = '多选';
      els.propFields.appendChild(buildMultiInfo(objs));
      const moveRowM = buildMoveLayerRow(objs);
      if (moveRowM) els.propFields.appendChild(moveRowM);
      els.propFields.appendChild(buildActions());
      return;
    }

    const o = objs[0];
    if (o.type === 'plank') {
      els.selTypeBadge.textContent = '木板';
      els.propFields.appendChild(buildRectFields(o));
      els.propFields.appendChild(buildColorBlock(o, NF.PLANK_COLORS));
      const moveRowP = buildMoveLayerRow(objs);
      if (moveRowP) els.propFields.appendChild(moveRowP);
      els.propFields.appendChild(buildActions());
      els.propFields.appendChild(buildLayerRow());
    } else if (o.type === 'anchor') {
      els.selTypeBadge.textContent = '平台';
      els.propFields.appendChild(buildRectFields(o));
      els.propFields.appendChild(buildColorBlock(o, NF.ANCHOR_COLORS));
      const moveRowA = buildMoveLayerRow(objs);
      if (moveRowA) els.propFields.appendChild(moveRowA);
      els.propFields.appendChild(buildActions());
      els.propFields.appendChild(buildLayerRow());
    } else if (o.type === 'nail') {
      els.selTypeBadge.textContent = '钉子';
      const grid = document.createElement('div');
      grid.className = 'prop-grid';
      grid.appendChild(numField('位置 X', 'x', NF.round(o.x, 1), { step: 1 }));
      grid.appendChild(numField('位置 Y', 'y', NF.round(o.y, 1), { step: 1 }));
      els.propFields.appendChild(grid);
      els.propFields.appendChild(buildNailRadius(o));
      els.propFields.appendChild(buildNailInfo(o));
      const moveRowN = buildMoveLayerRow(objs);
      if (moveRowN) els.propFields.appendChild(moveRowN);
      els.propFields.appendChild(buildActions());
    }
  }

  /* ---------------- 木板形状库（内置形状 + 自定义形状 + 画板） ---------------- */

  function shapeLib() {
    if (!App.project) return [];
    if (!Array.isArray(App.project.shapes)) App.project.shapes = [];
    return App.project.shapes;
  }

  function getLibShape(id) {
    const lib = shapeLib();
    for (let i = 0; i < lib.length; i++) if (lib[i].id === id) return lib[i];
    return null;
  }

  /* 当前「木板」工具要画出的形状（内置预设形状 / 自定义形状） */
  function currentShapeDef() {
    const ps = App.plankShape || { kind: 'rect', id: null };
    if (ps.kind === 'poly') {
      const s = getLibShape(ps.id);
      if (s) return { kind: 'poly', id: s.id, pts: s.pts, name: s.name, aspect: s.aspect || 1 };
      return { kind: 'rect', id: null, pts: null, name: '矩形', aspect: 180 / 32 };
    }
    const k = NF.SHAPE_DEFS[ps.kind] ? ps.kind : 'rect';
    const d = NF.SHAPE_DEFS[k];
    return { kind: k, id: null, pts: null, name: d.name, aspect: d.defW / d.defH };
  }

  /* 单击放置时使用的默认尺寸 */
  function shapeDefSize(def) {
    if (!def || !NF.SHAPE_DEFS[def.kind]) return { w: 180, h: 32 };
    if (def.kind === 'poly') {
      const w = 180;
      const h = Math.round(NF.clamp(w / (def.aspect || 1), 20, 420) * 10) / 10;
      return { w: w, h: h };
    }
    const d = NF.SHAPE_DEFS[def.kind];
    return { w: d.defW, h: d.defH };
  }

  /* 形状面板当前作用的对象：选择工具下只选中一块木板时，可以直接给它换形状 */
  function shapePanelTarget() {
    if (App.playing || App.tool !== 'select') return null;
    const objs = selected();
    if (objs.length === 1 && objs[0].type === 'plank') return objs[0];
    return null;
  }

  function setPlankShapePref(kind, id) {
    App.plankShape = { kind: kind, id: kind === 'poly' ? id : null };
    App.ui.plankShape = { kind: App.plankShape.kind, id: App.plankShape.id };
    NF.saveUI(App.ui);
  }

  function restorePlankShapePref() {
    const ps = App.ui && App.ui.plankShape;
    if (ps && typeof ps === 'object' && typeof ps.kind === 'string') {
      if (ps.kind === 'poly') {
        if (getLibShape(ps.id)) { App.plankShape = { kind: 'poly', id: ps.id }; return; }
        App.plankShape = { kind: 'rect', id: null };
        return;
      }
      if (NF.SHAPE_DEFS[ps.kind]) { App.plankShape = { kind: ps.kind, id: null }; return; }
    }
    App.plankShape = { kind: 'rect', id: null };
  }

  function shapeCardActive(kind, id, target) {
    if (target) {
      const ts = target.shape || 'rect';
      if (kind === 'poly') {
        if (ts !== 'poly' || id === null) return false;
        const s = getLibShape(id);
        return !!(s && Array.isArray(target.pts) && JSON.stringify(s.pts) === JSON.stringify(target.pts));
      }
      return ts === kind;
    }
    const def = currentShapeDef();
    if (kind === 'poly') return def.kind === 'poly' && def.id === id;
    return def.kind === kind;
  }

  function updateShapeSection() {
    if (!els.shapeSection) return;
    let target = shapePanelTarget();
    let show = false;
    if (!App.playing) {
      if (App.tool === 'plank') {
        show = true;
        target = null;
      } else if (target) {
        show = true;
      }
    }
    els.shapeSection.classList.toggle('hidden', !show);
    if (!show) return;
    renderShapeGrid(target);
    if (els.shapeNote) {
      els.shapeNote.textContent = target
        ? '点击形状即可把选中的木板切换成该形状；点「画板」还能自己画一个。'
        : '点选形状后，在画布上拖动或单击即可画出对应形状的木板；点「画板」可自绘任意形状。';
    }
  }

  function renderShapeGrid(target) {
    const grid = els.shapeGrid;
    if (!grid) return;
    grid.innerHTML = '';
    const previewColor = target
      ? target.color
      : (NF.isHexColor(App.lastPlankColor) ? App.lastPlankColor : NF.PLANK_COLORS[0]);
    const cards = [];

    NF.BUILTIN_SHAPES.forEach(function (kind) {
      const d = NF.SHAPE_DEFS[kind];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'shape-card';
      card.dataset.kind = kind;
      card.title = d.name;
      const cv = document.createElement('canvas');
      cv.className = 'shape-preview';
      const nm = document.createElement('span');
      nm.className = 'shape-name';
      nm.textContent = d.name;
      card.appendChild(cv);
      card.appendChild(nm);
      card.addEventListener('click', function () { pickShape(kind, null); });
      cards.push({ kind: kind, id: null, card: card, cv: cv, norm: NF.shapeNormPoly(kind), aspect: d.defW / d.defH });
      grid.appendChild(card);
    });

    shapeLib().forEach(function (s) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'shape-card';
      card.dataset.kind = 'poly';
      card.dataset.id = s.id;
      card.title = s.name + '（自定义形状）';
      const cv = document.createElement('canvas');
      cv.className = 'shape-preview';
      const nm = document.createElement('span');
      nm.className = 'shape-name';
      nm.textContent = s.name;
      const del = document.createElement('span');
      del.className = 'shape-del';
      del.title = '删除这个自定义形状';
      del.setAttribute('role', 'button');
      del.innerHTML = '<svg class="icon"><use href="#i-close"></use></svg>';
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        deleteCustomShape(s.id);
      });
      card.appendChild(cv);
      card.appendChild(nm);
      card.appendChild(del);
      card.addEventListener('click', function () { pickShape('poly', s.id); });
      cards.push({ kind: 'poly', id: s.id, card: card, cv: cv, norm: s.pts, aspect: s.aspect || 1 });
      grid.appendChild(card);
    });

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'shape-card shape-card-add';
    add.title = '打开画板，自己画一个木板形状';
    add.innerHTML = '<span class="shape-add-ico"><svg class="icon"><use href="#i-board"></use></svg></span>' +
      '<span class="shape-name">画板绘制</span>';
    add.addEventListener('click', openBoard);
    grid.appendChild(add);

    cards.forEach(function (it) {
      const active = shapeCardActive(it.kind, it.id, target);
      it.card.classList.toggle('active', active);
      R.drawShapePreview(it.cv, it.norm, previewColor, active, it.aspect);
    });
  }

  function pickShape(kind, id) {
    const libShape = kind === 'poly' ? getLibShape(id) : null;
    if (kind === 'poly' && !libShape) return;
    const target = shapePanelTarget();
    const shapeName = kind === 'poly' ? libShape.name : NF.SHAPE_DEFS[kind].name;
    if (target) {
      /* 换成这个形状后不能和同层木板重叠：先用探针试算，会重叠就不改 */
      const probe = Object.assign({}, target, { shape: kind });
      if (kind === 'poly') probe.pts = libShape.pts;
      else delete probe.pts;
      if (plankConflict(probe, [target.id])) {
        toast('「' + shapeName + '」套上去会和同层木板重叠，先挪开一点再试', 'warn');
        return;
      }
    }
    setPlankShapePref(kind, id);
    if (target) {
      if (kind === 'poly') {
        target.shape = 'poly';
        target.pts = NF.clone(libShape.pts);
      } else {
        target.shape = kind;
        delete target.pts;
      }
      commitHistory();
      rebuildSelectionPanel();
      toast('已把木板形状改为「' + shapeName + '」');
    } else {
      updateShapeSection();
    }
  }

  async function deleteCustomShape(id) {
    const s = getLibShape(id);
    if (!s) return;
    const ok = await askConfirm({
      title: '删除自定义形状',
      text: '确定删除「' + s.name + '」？已经放在画布上的木板会保留现有形状，不受影响。',
      okText: '删除'
    });
    if (!ok) return;
    const lib = shapeLib();
    const idx = lib.findIndex(function (x) { return x.id === id; });
    if (idx < 0) return;
    lib.splice(idx, 1);
    if (App.plankShape && App.plankShape.kind === 'poly' && App.plankShape.id === id) {
      setPlankShapePref('rect', null);
    }
    commitHistory();
    if (shapePanelTarget()) rebuildSelectionPanel();
    else updateShapeSection();
    toast('已删除自定义形状「' + s.name + '」');
  }

  /* ---------- 画板：自绘任意形状的木板 ---------- */

  const BOARD_W = 560, BOARD_H = 360, BOARD_GRID = 20;
  const board = {
    mode: 'poly',       /* 'poly' 逐点绘制 | 'free' 自由手绘 */
    snap: true,
    pts: [],            /* 当前顶点（画板逻辑坐标 560 × 360） */
    closed: false,
    hover: null,
    freehand: false,
    dpr: 1,
    open: false
  };

  function boardPointFromEvent(e) {
    const rect = els.boardCanvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * BOARD_W;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * BOARD_H;
    return { x: NF.clamp(x, 0, BOARD_W), y: NF.clamp(y, 0, BOARD_H) };
  }

  function boardSnapPoint(p) {
    if (!board.snap) return { x: NF.round(p.x, 1), y: NF.round(p.y, 1) };
    const g = BOARD_GRID;
    return {
      x: NF.clamp(Math.round(p.x / g) * g, 0, BOARD_W),
      y: NF.clamp(Math.round(p.y / g) * g, 0, BOARD_H)
    };
  }

  function boardTip(msg) {
    if (els.boardTip) els.boardTip.textContent = msg || '';
  }

  function boardModeTip() {
    if (board.closed) return '图形已闭合：点「保存到形状库」完成，或点「撤销一步」重新修改。';
    if (board.mode === 'free') return '按住拖动自由手绘，松开后自动平滑曲线、校直直线并闭合。';
    if (board.pts.length >= 3) return '继续单击添加顶点；点击起点、双击或按 Enter 闭合图形。';
    return '单击画布添加顶点（至少 3 个），首尾自动相连。';
  }

  function layoutBoardCanvas() {
    const cv = els.boardCanvas;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    board.dpr = dpr;
    const rw = rect.width || BOARD_W;
    const rh = rect.height || (rw * BOARD_H / BOARD_W);
    const cw = Math.max(1, Math.round(rw * dpr));
    const ch = Math.max(1, Math.round(rh * dpr));
    if (cv.width !== cw) cv.width = cw;
    if (cv.height !== ch) cv.height = ch;
  }

  function boardTracePoly(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
  }

  function drawBoardCanvas() {
    const cv = els.boardCanvas;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const dpr = board.dpr || 1;
    const lw = cv.width / dpr || BOARD_W;
    const lh = cv.height / dpr || BOARD_H;
    ctx.setTransform(dpr * (lw / BOARD_W), 0, 0, dpr * (lh / BOARD_H), 0, 0);
    ctx.clearRect(0, 0, BOARD_W, BOARD_H);

    /* 纸面 */
    const g = ctx.createLinearGradient(0, 0, BOARD_W * 0.25, BOARD_H);
    g.addColorStop(0, '#fbf5ea');
    g.addColorStop(0.6, '#f5ecd9');
    g.addColorStop(1, '#efe3cf');
    ctx.fillStyle = g;
    NF.roundRect(ctx, 0, 0, BOARD_W, BOARD_H, 14);
    ctx.fill();

    /* 网格 */
    ctx.save();
    NF.roundRect(ctx, 0, 0, BOARD_W, BOARD_H, 14);
    ctx.clip();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(120,86,44,.085)';
    ctx.beginPath();
    for (let x = BOARD_GRID; x < BOARD_W; x += BOARD_GRID) { ctx.moveTo(x, 0); ctx.lineTo(x, BOARD_H); }
    for (let y = BOARD_GRID; y < BOARD_H; y += BOARD_GRID) { ctx.moveTo(0, y); ctx.lineTo(BOARD_W, y); }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(120,86,44,.16)';
    ctx.beginPath();
    for (let x = BOARD_GRID * 5; x < BOARD_W; x += BOARD_GRID * 5) { ctx.moveTo(x, 0); ctx.lineTo(x, BOARD_H); }
    for (let y = BOARD_GRID * 5; y < BOARD_H; y += BOARD_GRID * 5) { ctx.moveTo(0, y); ctx.lineTo(BOARD_W, y); }
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = 'rgba(70,45,20,.2)';
    ctx.lineWidth = 1.5;
    NF.roundRect(ctx, 0.75, 0.75, BOARD_W - 1.5, BOARD_H - 1.5, 14);
    ctx.stroke();

    const pts = board.pts;

    /* 已闭合：木板外观的填充预览 */
    if (board.closed && pts.length >= 3) {
      ctx.save();
      ctx.shadowColor = 'rgba(74,44,14,.3)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      const fg = ctx.createLinearGradient(0, 0, 0, BOARD_H);
      fg.addColorStop(0, 'rgba(232,197,146,.96)');
      fg.addColorStop(0.5, 'rgba(214,172,118,.96)');
      fg.addColorStop(1, 'rgba(190,142,86,.96)');
      ctx.fillStyle = fg;
      boardTracePoly(ctx, pts);
      ctx.fill();
      ctx.restore();

      ctx.save();
      boardTracePoly(ctx, pts);
      ctx.clip();
      ctx.strokeStyle = 'rgba(120,72,30,.2)';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 6; i++) {
        const yy = 34 + i * 62;
        ctx.beginPath();
        ctx.moveTo(-10, yy);
        ctx.bezierCurveTo(BOARD_W * 0.3, yy + 16, BOARD_W * 0.62, yy - 16, BOARD_W + 10, yy + 8);
        ctx.stroke();
      }
      ctx.restore();

      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#a3642c';
      ctx.lineWidth = 2.6;
      boardTracePoly(ctx, pts);
      ctx.stroke();
    } else if (pts.length) {
      /* 未闭合：折线 + 跟随鼠标的预览线 */
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#b3763a';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();

      if (board.mode === 'poly' && board.hover) {
        const last = pts[pts.length - 1];
        const first = pts[0];
        const nearFirst = pts.length >= 3 &&
          Math.hypot(board.hover.x - first.x, board.hover.y - first.y) <= 16;
        ctx.strokeStyle = 'rgba(179,118,58,.7)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(last.x, last.y);
        ctx.lineTo(board.hover.x, board.hover.y);
        if (nearFirst) {
          ctx.moveTo(board.hover.x, board.hover.y);
          ctx.lineTo(first.x, first.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    /* 顶点 */
    if (board.mode === 'poly' && !board.closed && pts.length) {
      const first = pts[0];
      const hoverFirst = !!(board.hover && pts.length >= 3 &&
        Math.hypot(board.hover.x - first.x, board.hover.y - first.y) <= 16);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const isFirst = i === 0;
        ctx.beginPath();
        ctx.arc(p.x, p.y, isFirst ? 6.5 : 4.5, 0, NF.TAU);
        ctx.fillStyle = (isFirst && hoverFirst) ? '#7fb069' : '#fff7ea';
        ctx.fill();
        ctx.strokeStyle = '#a3642c';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (hoverFirst) {
        ctx.beginPath();
        ctx.arc(first.x, first.y, 12, 0, NF.TAU);
        ctx.strokeStyle = 'rgba(127,176,105,.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    /* 角落标注 */
    ctx.save();
    ctx.font = '600 10.5px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(92,62,30,.48)';
    ctx.fillText('画板 560 × 360 · 网格吸附 ' + (board.snap ? '开' : '关'), 14, BOARD_H - 16);
    ctx.restore();

    /* 元信息 */
    if (els.boardMeta) {
      if (board.closed && pts.length >= 3) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        pts.forEach(function (p) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        });
        els.boardMeta.textContent = '顶点 ' + pts.length + ' · 尺寸 ' +
          Math.round(maxX - minX) + ' × ' + Math.round(maxY - minY) + ' px';
      } else if (pts.length) {
        els.boardMeta.textContent = '顶点 ' + pts.length + ' 个（至少 3 个）';
      } else {
        els.boardMeta.textContent = '还没有顶点';
      }
    }
  }

  function onBoardDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const raw = boardPointFromEvent(e);
    if (board.mode === 'poly') {
      if (board.closed) {
        boardTip('图形已闭合：点「保存到形状库」完成，或点「撤销一步」重新修改。');
        return;
      }
      const p = boardSnapPoint(raw);
      if (board.pts.length >= 3) {
        const first = board.pts[0];
        if (Math.hypot(p.x - first.x, p.y - first.y) <= 16) {
          closeBoardPolygon();
          return;
        }
      }
      const last = board.pts[board.pts.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 4) return;
      board.pts.push(p);
      board.hover = p;
      boardTip(boardModeTip());
      drawBoardCanvas();
    } else {
      if (board.closed) { board.pts = []; board.closed = false; }
      board.freehand = true;
      board.pts = [raw];
      board.hover = raw;
      try { els.boardCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      boardTip('按住拖动自由手绘，松开后自动平滑曲线、校直直线并闭合。');
      drawBoardCanvas();
    }
  }

  function onBoardMove(e) {
    const raw = boardPointFromEvent(e);
    if (board.mode === 'free' && board.freehand) {
      const last = board.pts[board.pts.length - 1];
      if (!last || Math.hypot(raw.x - last.x, raw.y - last.y) >= 2.5) {
        if (board.pts.length < 1200) board.pts.push(raw);
        drawBoardCanvas();
      }
      return;
    }
    const p = board.mode === 'poly' ? boardSnapPoint(raw) : raw;
    const prev = board.hover;
    if (!prev || prev.x !== p.x || prev.y !== p.y) {
      board.hover = p;
      if (!board.closed) drawBoardCanvas();
    }
  }

  function onBoardUp(e) {
    if (board.mode !== 'free' || !board.freehand) return;
    board.freehand = false;
    try { els.boardCanvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const simp = NF.finishFreehand(board.pts);
    if (simp && simp.length >= 3) {
      board.pts = simp;
      board.closed = true;
      boardTip('已自动平滑曲线并闭合（' + simp.length + ' 个顶点）：可以改个名字，再点「保存到形状库」。');
    } else {
      board.pts = [];
      board.closed = false;
      boardTip('画得太小啦，请画一个更大的闭合图形（至少围出一小块面积）。');
    }
    drawBoardCanvas();
  }

  function onBoardLeave() {
    if (board.mode === 'poly' && !board.closed && !board.freehand && board.hover) {
      board.hover = null;
      drawBoardCanvas();
    }
  }

  function closeBoardPolygon() {
    if (board.closed || board.pts.length < 3) return;
    board.closed = true;
    board.hover = null;
    boardTip(boardModeTip());
    drawBoardCanvas();
  }

  function boardUndo() {
    if (board.freehand) return;
    if (board.closed) {
      board.closed = false;
      boardTip('已重新打开图形，可以继续调整顶点。');
    } else if (board.mode === 'poly' && board.pts.length) {
      board.pts.pop();
      boardTip(boardModeTip());
    } else if (board.mode === 'free' && board.pts.length) {
      board.pts = [];
      boardTip(boardModeTip());
    } else {
      boardTip(boardModeTip());
    }
    drawBoardCanvas();
  }

  function boardClear() {
    board.pts = [];
    board.closed = false;
    board.freehand = false;
    boardTip(boardModeTip());
    drawBoardCanvas();
  }

  function boardSetMode(mode) {
    mode = mode === 'free' ? 'free' : 'poly';
    if (board.mode === mode && !board.freehand) return;
    board.mode = mode;
    board.pts = [];
    board.closed = false;
    board.freehand = false;
    board.hover = null;
    if (els.boardModeSeg) {
      els.boardModeSeg.querySelectorAll('[data-mode]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-mode') === mode);
      });
    }
    boardTip(boardModeTip());
    drawBoardCanvas();
  }

  function setBoardSnap(on) {
    board.snap = !!on;
    if (els.boardSnap) els.boardSnap.checked = board.snap;
    drawBoardCanvas();
  }

  function nextCustomShapeName() {
    const lib = shapeLib();
    const used = new Set(lib.map(function (s) { return s.name; }));
    let n = lib.length + 1;
    let name = '自定义 ' + n;
    while (used.has(name) && n < 999) { n++; name = '自定义 ' + n; }
    return name;
  }

  function openBoard() {
    if (!level()) return;
    board.mode = 'poly';
    board.snap = true;
    board.pts = [];
    board.closed = false;
    board.hover = null;
    board.freehand = false;
    board.open = true;
    if (els.boardModeSeg) {
      els.boardModeSeg.querySelectorAll('[data-mode]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-mode') === 'poly');
      });
    }
    if (els.boardSnap) els.boardSnap.checked = true;
    if (els.boardName) els.boardName.value = nextCustomShapeName();
    els.boardModal.classList.remove('hidden');
    boardTip(boardModeTip());
    layoutBoardCanvas();
    drawBoardCanvas();
  }

  function closeBoard() {
    if (!els.boardModal) return;
    els.boardModal.classList.add('hidden');
    board.open = false;
    board.freehand = false;
  }

  function saveBoardShape() {
    if (!board.closed || board.pts.length < 3) {
      boardTip('先画出一个闭合的图形，再保存到形状库。');
      return;
    }
    const norm = NF.normalizeDrawnShape(board.pts);
    if (!norm) {
      boardTip('图形太小或面积太小，请画大一点再试。');
      return;
    }
    const lib = shapeLib();
    if (lib.length >= 48) {
      boardTip('自定义形状最多保存 48 个，请先删除一些不用的形状。');
      return;
    }
    let name = (els.boardName && els.boardName.value ? els.boardName.value : '').trim().slice(0, 12);
    if (!name) name = nextCustomShapeName();
    const entry = { id: NF.uid('sh'), name: name, pts: norm.pts, aspect: norm.aspect };
    lib.push(entry);
    setPlankShapePref('poly', entry.id);
    const target = shapePanelTarget();
    let applied = false;
    if (target) {
      /* 套到选中的木板上之前先试算：会与同层木板重叠就只入库、不应用 */
      const probe = Object.assign({}, target, { shape: 'poly', pts: entry.pts });
      if (!plankConflict(probe, [target.id])) {
        target.shape = 'poly';
        target.pts = NF.clone(entry.pts);
        applied = true;
      }
    }
    closeBoard();
    commitHistory();
    if (target) rebuildSelectionPanel();
    else updateShapeSection();
    if (target && !applied) {
      toast('已添加自定义形状「' + name + '」，但套到选中的木板上会和同层木板重叠，已保留原形状', 'warn');
    } else {
      toast('已添加自定义形状「' + name + '」' + (target ? '，并应用到选中的木板' : '，并选用它继续画木板'));
    }
  }

  function bindBoardEvents() {
    if (!els.boardModal) return;
    if (els.btnOpenBoard) els.btnOpenBoard.addEventListener('click', openBoard);
    if (els.btnBoardClose) els.btnBoardClose.addEventListener('click', closeBoard);
    if (els.btnBoardCancel) els.btnBoardCancel.addEventListener('click', closeBoard);
    if (els.btnBoardSave) els.btnBoardSave.addEventListener('click', saveBoardShape);
    if (els.btnBoardUndo) els.btnBoardUndo.addEventListener('click', boardUndo);
    if (els.btnBoardClear) els.btnBoardClear.addEventListener('click', boardClear);
    if (els.boardSnap) {
      els.boardSnap.addEventListener('change', function () { setBoardSnap(els.boardSnap.checked); });
    }
    if (els.boardModeSeg) {
      els.boardModeSeg.querySelectorAll('[data-mode]').forEach(function (b) {
        b.addEventListener('click', function () { boardSetMode(b.getAttribute('data-mode')); });
      });
    }
    els.boardModal.addEventListener('pointerdown', function (e) {
      if (e.target === els.boardModal) closeBoard();
    });
    const cv = els.boardCanvas;
    if (cv) {
      cv.addEventListener('pointerdown', onBoardDown);
      cv.addEventListener('pointermove', onBoardMove);
      cv.addEventListener('pointerup', onBoardUp);
      cv.addEventListener('pointercancel', onBoardUp);
      cv.addEventListener('pointerleave', onBoardLeave);
      cv.addEventListener('dblclick', function (e) {
        e.preventDefault();
        if (board.mode === 'poly' && !board.closed && board.pts.length >= 3) closeBoardPolygon();
      });
      cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }
    window.addEventListener('resize', function () {
      if (board.open) { layoutBoardCanvas(); drawBoardCanvas(); }
    });
  }

  /* ---------------- 试玩 ---------------- */

  function updatePlayHud(info) {
    if (!info) return;
    if (typeof info.nailsLeft === 'number') els.hudNails.textContent = info.nailsLeft;
    if (typeof info.timeMs === 'number') els.hudTime.textContent = NF.fmtTime(info.timeMs);
    /* 钉子缩小效果会在取走钉子后失效，道具栏的「生效中」高亮要跟着刷新 */
    updatePlayTools();
  }

  /* 试玩道具栏：随试玩状态（未用 / 已用 / 本局结束）刷新三个道具按钮 */
  function updatePlayTools() {
    if (!els.playTools) return;
    const st = (App.playing && NF.Play && NF.Play.tools) ? NF.Play.tools() : null;
    els.playTools.classList.toggle('hidden', !App.playing);
    [
      ['reroll', els.btnToolReroll, els.cntToolReroll],
      ['clear', els.btnToolClear, els.cntToolClear],
      ['shrink', els.btnToolShrink, els.cntToolShrink]
    ].forEach(function (it) {
      const id = it[0], btn = it[1], cnt = it[2];
      const n = st ? (st[id] | 0) : 0;
      if (cnt) cnt.textContent = '×' + n;
      if (btn) {
        btn.disabled = !st || !!st.ended || n <= 0;
        btn.classList.toggle('used', n <= 0);
        /* 「钉子缩小」生效期间（还没取走下一枚钉子）按钮保持高亮，提示其余钉子仍是缩小状态 */
        btn.classList.toggle('live', id === 'shrink' && !!(st && st.shrinkActive && !st.ended));
      }
    });
  }

  function usePlayTool(id) {
    if (!App.playing || !NF.Play || !NF.Play.useTool) return;
    const res = NF.Play.useTool(id);
    if (res && !res.ok) toast(res.msg || '这个道具现在用不了', 'warn');
    updatePlayTools();
  }

  /* ---------------- 圆形底板（试玩时按住底板滑动：只旋转纸面上的平台 / 木板 / 钉子，
   * 纸面、回收线、整个界面始终保持正立、大小不变；重力始终竖直向下） ---------------- */

  const PLATE_TURN_EPS = 0.03;   /* 起转阈值（弧度，约 1.7°）：按住后累计转角超过它才算拖动旋转，以下的抖动仍当作轻点 */

  let plateHold = null;   /* 正在按住底板：{ id, last, acc, moved }（last = 上一帧指针相对底板中心的屏幕方位角；
                           * acc = 还没起转的累计转角；moved = 是否已经真正转动过） */

  /* 底板圆心（棋盘中心）的屏幕坐标 */
  function plateScreenCenter() {
    const lv = level();
    if (!lv) return null;
    return R.worldToScreen(lv.width / 2, lv.height / 2, App.view);
  }

  /* 屏幕点是否落在圆形底板内（底板在纸面坐标里是圆心为棋盘中心、半径 Play.plateRadius() 的圆） */
  function inBasePlate(sx, sy) {
    const lv = level();
    if (!lv || !NF.Play || !NF.Play.plateRadius) return false;
    const r = NF.Play.plateRadius();
    if (!(r > 0)) return false;
    const w = R.screenToWorld(sx, sy, App.view);
    return NF.pointDist(w.x, w.y, lv.width / 2, lv.height / 2) <= r;
  }

  /* 试玩时的鼠标指针：可拔的钉子 pointer / 底板 grab / 按住旋转中 grabbing / 其它 default */
  function setPlateCursor(sx, sy) {
    const id = (NF.Play && NF.Play.updateHover) ? NF.Play.updateHover(sx, sy, App.view) : null;
    els.canvas.style.cursor = plateHold ? 'grabbing' : (id ? 'pointer' : (inBasePlate(sx, sy) ? 'grab' : 'default'));
    return id;
  }

  /* 按住底板：立刻进入按住状态（不需要等待），以指针相对底板圆心的方位角作为起点 */
  function beginPlateHold(e, p) {
    const c = plateScreenCenter();
    if (!c) return false;
    plateHold = { id: e.pointerId, last: Math.atan2(p.y - c.y, p.x - c.x), acc: 0, moved: false };
    try { els.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    els.canvas.style.cursor = 'grabbing';
    return true;
  }

  /* 按住滑动：1:1 跟随指针绕底板中心转过的角度（离圆心太近时方位角不稳定，留一个死区不输出角度）。
   * 起转前先把转角累计在 acc 里：超过 PLATE_TURN_EPS 才真正开始旋转（并把累计的转角一起补上，保持 1:1），
   * 没超过就松手则当作轻点。 */
  function movePlateRotate(sx, sy) {
    if (!plateHold) return;
    const c = plateScreenCenter();
    if (!c) return;
    const dx = sx - c.x, dy = sy - c.y;
    const cur = Math.atan2(dy, dx);
    const dead = Math.max(16, 30 * App.view.scale);
    if (dx * dx + dy * dy < dead * dead) { plateHold.last = cur; return; }
    const d = Math.atan2(Math.sin(cur - plateHold.last), Math.cos(cur - plateHold.last));
    plateHold.last = cur;
    if (!d || !isFinite(d)) return;
    if (!plateHold.moved) {
      plateHold.acc += d;
      if (Math.abs(plateHold.acc) < PLATE_TURN_EPS) return;
      plateHold.moved = true;
      const a0 = plateHold.acc;
      plateHold.acc = 0;
      NF.Play.setPlateActive(true);
      if (NF.Play.state) NF.Play.state.hoverId = null;
      NF.Play.rotateTurn(a0);
      return;
    }
    NF.Play.rotateTurn(d);
  }

  function endPlateHold(e) {
    if (!plateHold) return;
    if (e && e.pointerId !== undefined && e.pointerId !== plateHold.id) return;
    const pid = plateHold.id;
    plateHold = null;
    if (NF.Play && NF.Play.setPlateActive) NF.Play.setPlateActive(false);
    try { els.canvas.releasePointerCapture(pid); } catch (err) { /* ignore */ }
  }

  /* 中断所有底板交互（重置本局 / 退出试玩 / 通关 / 失败 / 窗口失焦时调用） */
  function stopPlateInteraction() {
    endPlateHold(null);
    if (NF.Play && NF.Play.setPlateActive) NF.Play.setPlateActive(false);
    els.canvas.style.cursor = 'default';
  }

  function enterPlay() {
    if (App.playing) return;
    const lv = level();
    if (!lv) return;
    const hasPlank = lv.objects.some(function (o) { return o.type === 'plank'; });
    const hasNail = lv.objects.some(function (o) { return o.type === 'nail'; });
    if (!hasPlank && !hasNail) {
      toast('关卡还是空的，先放几块木板和钉子吧', 'warn');
      return;
    }
    saveNow(true);
    App.playing = true;
    App.selection.clear();
    App.hover = null;
    App.drag = null;
    App.pan = null;
    App.spaceDown = false;
    stopPlateInteraction();
    rebuildSelectionPanel();
    els.app.classList.add('playing');
    els.playHud.classList.remove('hidden');
    els.winCard.classList.add('hidden');
    setWinCardMode(false);
    els.winNote.classList.add('hidden');
    els.winNote.textContent = '';
    els.exportMenu.classList.add('hidden');
    App.viewManual = false;
    resizeCanvas();
    fitPlayView();
    updateStatusMode();
    updateCounts();
    els.canvas.style.cursor = 'default';

    NF.Play.start(lv, {
      onHud: updatePlayHud,
      onWin: handleWin,
      onFail: handleFail
    }, App.view, App.viewport);
    updatePlayHud({
      nailsLeft: lv.objects.filter(function (o) { return o.type === 'nail'; }).length,
      timeMs: 0
    });
    updatePlayTools();

    if (!hasNail) toast('这关还没有钉子，试玩会快速判定通关', 'warn');
  }

  function exitPlay() {
    if (!App.playing) return;
    App.playing = false;
    stopPlateInteraction();
    NF.Play.stop();
    els.app.classList.remove('playing');
    els.playHud.classList.add('hidden');
    updatePlayTools();
    els.winCard.classList.add('hidden');
    App.viewManual = false;
    resizeCanvas();
    fitView();
    updateStatusMode();
    updateCounts();
    updateShapeSection();
    App.hover = null;
    updateCursor();
  }

  function resetPlay() {
    if (!App.playing) return;
    stopPlateInteraction();   /* 重置会清掉按住状态，底板转回 0° */
    NF.Play.reset();
    updatePlayTools();
    els.winCard.classList.add('hidden');
    setWinCardMode(false);
    els.winNote.classList.add('hidden');
    els.winNote.textContent = '';
    els.playStateText.textContent = '试玩模式';
    const lv = level();
    updatePlayHud({
      nailsLeft: lv.objects.filter(function (o) { return o.type === 'nail'; }).length,
      timeMs: 0
    });
    updateHint();
  }

  /* 结算卡片两种状态：通关（绿色对勾）/ 通关失败（红色叉） */
  function setWinCardMode(fail) {
    if (!els.winCard) return;
    els.winCard.classList.toggle('fail', !!fail);
    if (els.winTitle) els.winTitle.textContent = fail ? '通关失败' : '全部拆完！';
    if (els.winSub) els.winSub.textContent = fail ? '五个额外采集槽全满了，没有地方再放钉子。' : '这块板子，干净利落。';
    if (els.winBadgeUse) els.winBadgeUse.setAttribute('href', fail ? '#i-close' : '#i-check');
  }

  function handleWin(info) {
    stopPlateInteraction();
    setWinCardMode(false);
    els.winTime.textContent = NF.fmtTime(info.timeMs);
    els.winNails.textContent = (typeof info.pulled === 'number' ? info.pulled : info.nails) + ' 枚';
    if (info.auto > 0) {
      els.winNote.textContent = '另有 ' + info.auto + ' 枚钉子随木板落入回收线，一起回收了。';
      els.winNote.classList.remove('hidden');
    } else {
      els.winNote.textContent = '';
      els.winNote.classList.add('hidden');
    }
    els.winCard.classList.remove('hidden');
    els.playStateText.textContent = '试玩模式 · 已通关';
    updatePlayTools();
  }

  /* 五个额外采集槽全部占满 → 通关失败 */
  function handleFail(info) {
    stopPlateInteraction();
    setWinCardMode(true);
    els.winTime.textContent = NF.fmtTime(info.timeMs);
    els.winNails.textContent = (typeof info.pulled === 'number' ? info.pulled : 0) + ' 枚';
    els.winNote.textContent = '小提示：先点与采集器同色的钉子，集满 3 枚让采集器刷新颜色，额外槽里的同色钉子才会被带走；两个采集器都带不走的颜色要留到最后再点。';
    els.winNote.classList.remove('hidden');
    els.winCard.classList.remove('hidden');
    els.playStateText.textContent = '试玩模式 · 通关失败';
    updatePlayTools();
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindLevelEvents() {
    els.inpName.addEventListener('input', function () {
      const lv = level();
      if (!lv) return;
      lv.name = els.inpName.value.slice(0, 30) || '未命名关卡';
      const opt = els.levelSelect.options[App.levelIndex];
      if (opt) opt.textContent = (App.levelIndex + 1) + '. ' + lv.name;
      scheduleAutosave();
    });
    els.inpName.addEventListener('change', function () {
      const lv = level();
      if (!lv) return;
      if (!els.inpName.value.trim()) {
        lv.name = '未命名关卡';
        els.inpName.value = lv.name;
      }
      commitHistory();
    });

    els.inpWinMode.addEventListener('change', function () {
      const lv = level();
      if (!lv) return;
      lv.winMode = els.inpWinMode.value === 'nails' ? 'nails' : 'drop';
      commitHistory();
      updateHint();
    });

    els.inpGravity.addEventListener('input', function () {
      const lv = level();
      if (!lv) return;
      const v = parseFloat(els.inpGravity.value);
      if (!isFinite(v)) return;
      lv.gravity = NF.round(NF.clamp(v, 0.3, 3), 1);
      els.gravVal.textContent = Number(lv.gravity).toFixed(1) + '×';
      setRangeFill(els.inpGravity);
    });
    els.inpGravity.addEventListener('change', function () {
      commitHistory();
    });

    if (els.inpNailScale) {
      els.inpNailScale.addEventListener('input', function () {
        const lv = level();
        if (!lv) return;
        const v = parseFloat(els.inpNailScale.value);
        if (!isFinite(v)) return;
        lv.nailScale = NF.round(NF.clamp(v, NF.NAIL_SCALE_MIN, NF.NAIL_SCALE_MAX), 2);
        els.nailScaleVal.textContent = NF.nailScaleOf(lv).toFixed(1) + '×';
        setRangeFill(els.inpNailScale);
        /* 钉子实际半径变了：钉帽覆盖到的木板/平台、开局可点击枚数都可能变化 */
        rebuildSelectionPanel();
        renderCollectorPanel();
      });
      els.inpNailScale.addEventListener('change', function () {
        commitHistory();
      });
    }

    /* 木板不透明度：全局显示设置，实时生效（编辑器常驻 rAF 重绘，试玩直接读 R.PLANK_ALPHA），
     * 记入 UI 偏好并自动保存；不改关卡数据，所以不进入撤销历史 */
    if (els.inpPlankAlpha) {
      els.inpPlankAlpha.addEventListener('input', function () {
        const v = parseFloat(els.inpPlankAlpha.value);
        if (!isFinite(v)) return;
        const a = R.setPlankAlpha(v);
        App.ui.plankAlpha = a;
        els.plankAlphaVal.textContent = Math.round(a * 100) + '%';
        setRangeFill(els.inpPlankAlpha);
        NF.saveUI(App.ui);
      });
    }

    /* 木板轮廓粗细（描边线宽，R.PLANK_OUTLINE 屏幕像素，0 = 不画描边）。
     * 同木板不透明度：全局显示设置，实时生效，记入 UI 偏好并自动保存，不进入撤销历史 */
    if (els.inpPlankOutline) {
      els.inpPlankOutline.addEventListener('input', function () {
        const v = parseFloat(els.inpPlankOutline.value);
        if (!isFinite(v)) return;
        const o = R.setPlankOutline(v);
        App.ui.plankOutline = o;
        els.plankOutlineVal.textContent = o.toFixed(1) + 'px';
        setRangeFill(els.inpPlankOutline);
        NF.saveUI(App.ui);
      });
    }
    if (els.btnPlankPaletteReset) {
      els.btnPlankPaletteReset.addEventListener('click', function () {
        const lv = level();
        if (!lv) return;
        lv.plankPalette = NF.PLANK_COLORS.slice();
        syncPlankPaletteUI();
        commitHistory();
        toast('已恢复默认 8 色木板配色');
      });
    }

    els.inpClearY.addEventListener('change', function () {
      const lv = level();
      if (!lv) return;
      const v = Math.round(NF.clamp(parseFloat(els.inpClearY.value) || 0, 0, lv.height));
      lv.clearY = v;
      els.inpClearY.value = v;
      commitHistory();
    });

    els.inpGrid.addEventListener('change', function () {
      const lv = level();
      if (!lv) return;
      const v = Math.round(NF.clamp(parseFloat(els.inpGrid.value) || 20, 4, 80));
      lv.grid = v;
      els.inpGrid.value = v;
      commitHistory();
    });

    els.inpWidth.addEventListener('change', applyCanvasSize);
    els.inpHeight.addEventListener('change', applyCanvasSize);

    els.inpSnap.addEventListener('change', function () {
      const lv = level();
      if (!lv) return;
      lv.snap = els.inpSnap.checked;
      commitHistory();
    });
  }

  function applyCanvasSize() {
    const lv = level();
    if (!lv) return;
    const w = Math.round(NF.clamp(parseFloat(els.inpWidth.value) || lv.width, 360, 4000));
    const h = Math.round(NF.clamp(parseFloat(els.inpHeight.value) || lv.height, 360, 4000));
    els.inpWidth.value = w;
    els.inpHeight.value = h;
    if (w === lv.width && h === lv.height) return;
    lv.width = w;
    lv.height = h;
    lv.clearY = NF.clamp(lv.clearY, 0, h);
    els.inpClearY.max = h;
    els.inpClearY.value = lv.clearY;
    commitHistory();
    fitView();
  }

  function bindEvents() {
    document.querySelectorAll('.tool').forEach(function (btn) {
      btn.addEventListener('click', function () { setTool(btn.dataset.tool); });
    });

    els.levelSelect.addEventListener('change', function () {
      const idx = App.project.levels.findIndex(function (l) { return l.id === els.levelSelect.value; });
      if (idx < 0) return;
      App.levelIndex = idx;
      App.selection.clear();
      App.hover = null;
      syncActiveLayer();
      rebuildLevelSelect();
      fillLevelFields();
      rebuildSelectionPanel();
      updateCounts();
      updateStatusMode();
      updateHistoryButtons();
      fitView();
      scheduleAutosave();
    });

    els.btnNewLevel.addEventListener('click', addLevel);
    els.btnDupLevel.addEventListener('click', duplicateLevel);
    els.btnDelLevel.addEventListener('click', deleteLevel);
    els.btnUndo.addEventListener('click', undo);
    els.btnRedo.addEventListener('click', redo);

    els.btnImport.addEventListener('click', triggerImport);
    els.btnImport2.addEventListener('click', triggerImport);
    els.fileInput.addEventListener('change', function () {
      const f = els.fileInput.files && els.fileInput.files[0];
      if (f) handleImportFile(f);
    });

    els.btnExport2.addEventListener('click', function () { doExport('json'); });
    els.btnExport.addEventListener('click', function (e) {
      e.stopPropagation();
      els.exportMenu.classList.toggle('hidden');
    });
    els.exportMenu.querySelectorAll('[data-export]').forEach(function (b) {
      b.addEventListener('click', function () {
        doExport(b.getAttribute('data-export'));
        els.exportMenu.classList.add('hidden');
      });
    });
    document.addEventListener('pointerdown', function (e) {
      if (!e.target.closest || !e.target.closest('.menu-wrap')) {
        els.exportMenu.classList.add('hidden');
      }
    });

    els.btnPlay.addEventListener('click', enterPlay);
    els.btnHelp.addEventListener('click', openHelp);
    els.btnExitPlay.addEventListener('click', exitPlay);
    els.btnResetPlay.addEventListener('click', resetPlay);
    els.btnWinAgain.addEventListener('click', resetPlay);
    els.btnWinExit.addEventListener('click', exitPlay);

    /* 试玩道具：随机颜色 / 清理额外槽 / 钉子缩小（每局各 1 次） */
    [[els.btnToolReroll, 'reroll'], [els.btnToolClear, 'clear'], [els.btnToolShrink, 'shrink']].forEach(function (it) {
      if (!it[0]) return;
      it[0].addEventListener('click', function (e) {
        e.preventDefault();
        it[0].blur();
        usePlayTool(it[1]);
      });
    });

    els.btnFitTool.addEventListener('click', fitView);
    els.btnFitView.addEventListener('click', fitView);
    els.btnZoomIn.addEventListener('click', function () { zoomBy(1.2); });
    els.btnZoomOut.addEventListener('click', function () { zoomBy(1 / 1.2); });
    els.btnZoomReset.addEventListener('click', fitView);

    els.canvas.addEventListener('pointerdown', onPointerDown);
    els.canvas.addEventListener('pointermove', onPointerMove);
    els.canvas.addEventListener('pointerup', onPointerUp);
    els.canvas.addEventListener('pointercancel', onPointerUp);
    els.canvas.addEventListener('pointerleave', function () {
      if (!App.drag && !App.pan) {
        App.mouse.inside = false;
        App.hover = null;
        updateCursor();
      }
    });
    window.addEventListener('pointerup', function (e) {
      if (e.target !== els.canvas && (App.drag || App.pan || plateHold)) onPointerUp(e);
    });

    els.canvas.addEventListener('wheel', function (e) {
      if (App.playing) return;
      e.preventDefault();
      const p = screenPoint(e);
      zoomAt(Math.exp(-e.deltaY * 0.0014), p.x, p.y);
      updateHover();
    }, { passive: false });

    els.canvas.addEventListener('dblclick', function (e) {
      if (App.playing) return;
      const p = screenPoint(e);
      if (!pickAt(p.x, p.y)) fitView();
    });
    els.canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', function () {
      App.spaceDown = false;
      if (App.playing) stopPlateInteraction();
      updateCursor();
    });

    bindLevelEvents();
    bindLayerEvents();
    bindCollectorEvents();
    bindBoardEvents();

    document.querySelectorAll('[data-close="helpModal"]').forEach(function (b) {
      b.addEventListener('click', closeHelp);
    });
    els.helpDontShow.addEventListener('change', function () {
      App.ui.helpSeen = els.helpDontShow.checked;
      NF.saveUI(App.ui);
    });
    els.helpModal.addEventListener('pointerdown', function (e) {
      if (e.target === els.helpModal) closeHelp();
    });

    els.confirmOk.addEventListener('click', function () { resolveConfirm(true); });
    els.confirmCancel.addEventListener('click', function () { resolveConfirm(false); });
    els.confirmModal.addEventListener('pointerdown', function (e) {
      if (e.target === els.confirmModal) resolveConfirm(false);
    });

    bindColorPickerEvents();
  }

  /* ---------------- 启动 ---------------- */

  let lastTs = 0;

  function frame(ts) {
    const dt = lastTs ? Math.min(50, ts - lastTs) : 16.7;
    lastTs = ts;
    if (!App.project) {
      requestAnimationFrame(frame);
      return;
    }
    try {
      if (App.playing) {
        const vp = App.viewport;
        App.ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
        App.ctx.clearRect(0, 0, vp.w, vp.h);
        /* 视图不随底板角度变化：只推进物理并渲染（底板上的部件在 Play.render 内部绕棋盘中心旋转） */
        NF.Play.step(dt);
        NF.Play.render(App.ctx, App.view, vp);
      } else {
        renderEditor();
      }
    } catch (err) {
      console.error('[拆钉工坊] 渲染错误', err);
    }
    requestAnimationFrame(frame);
  }

  function init() {
    let loaded = null;
    try {
      loaded = NF.loadProject();
    } catch (err) {
      loaded = null;
    }

    let migratedPortrait = false;
    let migratedOldPortraitDemo = false;
    let migratedTripleDemo = false;
    if (loaded && loaded.project) {
      App.project = loaded.project;
      App.levelIndex = NF.clamp(loaded.levelIndex || 0, 0, loaded.project.levels.length - 1);
      setSaveChip('saved');
      /* 旧版示例存档：横屏（1600 × 900）升级为竖屏示例（720 × 1280）；
       * 旧版竖屏示例（含同层木板重叠）升级为修正后的示例；
       * 旧版竖屏示例（第 1 关 8 枚钉子）升级为第 1 关 9 枚钉子的示例 */
      if (loaded.legacyDemo || loaded.legacyPortraitDemo || loaded.legacyTripleDemo) {
        migratedOldPortraitDemo = !loaded.legacyDemo && !!loaded.legacyPortraitDemo;
        migratedTripleDemo = !loaded.legacyDemo && !loaded.legacyPortraitDemo && !!loaded.legacyTripleDemo;
        App.project = NF.makeDemoProject();
        App.levelIndex = 0;
        App.ui.layerByLevel = {};
        NF.saveUI(App.ui);
        migratedPortrait = true;
      }
    } else {
      App.project = NF.makeDemoProject();
      App.levelIndex = 0;
    }
    shapeLib();
    restorePlankShapePref();

    initHistory();
    syncActiveLayer();
    bindEvents();
    rebuildLevelSelect();
    fillLevelFields();
    rebuildSelectionPanel();
    updateCounts();
    updateStatusMode();
    resizeCanvas();
    updateZoomText();

    if (window.ResizeObserver) {
      const ro = new ResizeObserver(function () { resizeCanvas(); });
      ro.observe(els.stage);
    } else {
      window.addEventListener('resize', resizeCanvas);
    }

    if (!loaded || migratedPortrait) {
      saveNow(true);
    }
    if (migratedPortrait) {
      const msg = migratedTripleDemo
        ? '示例关卡已更新：第 1 关改为 9 枚钉子（3 的倍数），每种颜色的钉子都按 3 枚一组分配'
        : migratedOldPortraitDemo
          ? '示例关卡已更新：修正了同层木板重叠，可在「帮助」里查看新规则'
          : '示例关卡已升级为竖屏画布（720 × 1280）';
      setTimeout(function () { toast(msg); }, 900);
    }

    /* 本地存储自检 */
    try {
      localStorage.setItem('__nailforge_test__', '1');
      localStorage.removeItem('__nailforge_test__');
    } catch (err) {
      els.storageNote.textContent = '本地存储不可用，请及时导出 JSON 备份。';
      setSaveChip('error');
    }

    requestAnimationFrame(frame);

    if (App.ui.helpSeen !== true) {
      setTimeout(function () { openHelp(); }, 520);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
